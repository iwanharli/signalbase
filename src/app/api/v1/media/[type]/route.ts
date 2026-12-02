import { NextResponse } from "next/server";
import { allowsType } from "@/lib/media/keyScope";
import { resolveMediaType, type MediaItem, type MediaType } from "@/lib/media/types";
import { categoryBreakdown, categoryPage, categoryTrend, classificationsFor, effectiveCategoryFilter, keyCategories } from "@/lib/server/ai/classifications";
import { apiPreflight, apiRoute, type ApiCaller } from "@/lib/server/apiKey";
import { sourceErrorResponse } from "@/lib/server/bank/errors";
import { clampHistory } from "@/lib/server/plan";
import { analysisForPlan } from "@/lib/media/planAnalysis";
import { breakdown, BREAKDOWN_FIELDS, countCapped, fetchItemsByCode, filterOptions, isBreakdownField, listItems, moodBreakdown, moodsForCodes } from "@/lib/server/bank";
import { sentimentOf, sentimentSplit } from "@/lib/media/sentiment";
import { matchedKeywords } from "@/lib/server/bank/socialMetadata";
import { COUNT_CAP } from "@/lib/server/bank/stats";
import { ANY_LABEL, firstManualLabel } from "@/lib/media/manualLabels";
import { itemLabelsFor, labelPage, projectLabels } from "@/lib/server/manualLabels";
import { imageKeywordMatches, withImageSearch } from "@/lib/server/media/textSignals";
import { onlyInImages } from "@/lib/media/keywordMatches";

const DEFAULT_PAGE_SIZE = 24;
const MAX_PAGE_SIZE = 100;

type Context = { params: Promise<{ type: string }> };

// Public read API over the source database, limited to the API key's scope (keywords and fixed filters).
//   GET /api/v1/media/{social|online}?from=&to=&q=&source=&mood=&sort=&page=&size=&…
//   GET /api/v1/media/{social|online}?aiCategory=QW3&from=&to=&sort=&page=&size=   items in one AI category
//   GET /api/v1/media/{social|online}?view=summary&…   total + split by mood (+ AI categories)
//   GET /api/v1/media/{social|online}?view=breakdown&by=day|source|province|city|mood&from=&to=&…   items per group, each
//       with its emotions (social) or sentiments (online) and a negative/neutral/positive split; `from` defaults to 30 days
//       ago; city is online only. Not combined with label or aiCategory.
//   GET /api/v1/media/{social|online}?view=options     choices for filter dropdowns (sources, provinces, moods, post types)
//   GET /api/v1/media/{social|online}?view=trend&interval=week|day&from=&to=   labelled items per period and AI category
//   GET /api/v1/media/{social|online}?label=Hoaks&…    items with one manual label (label=__any: every labelled item);
//       works with the other filters, aiCategory and view=summary. Items carry `labels` (all of them) and `manualLabel`
//       (the first one a person gave, in the project's order) when the key has label choices.
// Totals are capped at COUNT_CAP to keep every request fast; `capped` says when that happened.
/** CORS preflight for browser calls from sites the key allows. */
export const OPTIONS = (req: Request) => apiPreflight(req);

export const GET = apiRoute(async (req: Request, { params }: Context, { keyId, scope: keyScope, historyDays, analysis }: ApiCaller) => {
  // ?q= also finds items whose image text matches it (media worker); the key's own scope already includes items that
  // match its keywords only through their images (apiRoute → withImageCodes).
  const scope = await withImageSearch(keyScope, new URL(req.url).searchParams.get("q"));
  const type = resolveMediaType((await params).type);
  if (!type) return NextResponse.json({ error: "Jenis tidak dikenal: pakai social atau online" }, { status: 404 });
  if (!allowsType(scope, type)) return NextResponse.json({ error: `Kunci ini tidak punya akses ke media ${type}` }, { status: 403 });
  // The plan's history window narrows every request (a later `from` from the caller is kept).
  const query = clampHistory(new URL(req.url).searchParams, historyDays);

  try {
    const [categories, labelChoices] = await Promise.all([keyCategories(keyId, type), projectLabels(keyId)]);
    // Manual labels (set by people in the panel; separate from AI categorisation).
    const manualLabel = query.get("label");
    if (manualLabel?.startsWith("__") && manualLabel !== ANY_LABEL) return NextResponse.json({ error: "Nilai label tidak dikenal" }, { status: 400 });
    if (manualLabel && !labelChoices) return NextResponse.json({ error: "Kunci ini tidak memakai label manual" }, { status: 400 });

    if (query.get("view") === "trend") {
      if (!categories) return NextResponse.json({ error: "Kunci ini tidak memakai kategorisasi AI" }, { status: 400 });
      return NextResponse.json(await categoryTrend(keyId, type, categories, query.get("interval") === "day" ? "day" : "week", query));
    }

    if (query.get("view") === "breakdown") {
      const by = query.get("by");
      if (!isBreakdownField(by)) return NextResponse.json({ error: `Parameter by tidak valid: pakai ${BREAKDOWN_FIELDS.join(", ")}` }, { status: 400 });
      if (by === "city" && type !== "online") return NextResponse.json({ error: "by=city hanya untuk media online" }, { status: 400 });
      // Counts run over the source database only, so they cannot follow labels or AI categories (stored in Signalbase).
      if (manualLabel || query.get("aiCategory") || (categories && await effectiveCategoryFilter(keyId, null))) {
        return NextResponse.json({ error: "view=breakdown belum bisa digabung dengan label atau kategori AI" }, { status: 400 });
      }
      const range = withDefaultFrom(query);
      const rows = await breakdown(type, range, scope, by);
      return NextResponse.json({
        by, from: range.get("from"), to: range.get("to"), total: rows.reduce((sum, row) => sum + row.n, 0),
        items: rows.map((row) => ({ ...row, sentiment: sentimentSplit(row.moods) })),
      });
    }

    if (query.get("view") === "options") {
      const { sources, moods, provinces, postTypes } = await filterOptions(type);
      return NextResponse.json({ sources, moods, provinces, postTypes, manualLabels: labelChoices ?? [] });
    }

    if (query.get("view") === "summary") {
      if (manualLabel) {
        const aiFilter = categories ? await effectiveCategoryFilter(keyId, query.get("aiCategory")) : null;
        const { total, all } = await labelPage(keyId, type, manualLabel, query, scope, { limit: 0, offset: 0 }, aiFilter);
        return NextResponse.json({ total, capped: false, moods: await moodsForCodes(type, all.slice(0, 10_000)) });
      }
      // A key that serves labelled items only, or an AI category filter: count and split those items.
      const labelledFilter = categories ? await effectiveCategoryFilter(keyId, query.get("aiCategory")) : null;
      if (labelledFilter) {
        const { total, codes, all } = await categoryPage(keyId, type, labelledFilter, query, scope, { limit: 10_000, offset: 0 });
        const [moods, aiCategories] = await Promise.all([moodsForCodes(type, (all ?? codes).slice(0, 10_000)), categoryBreakdown(keyId, type, categories!)]);
        return NextResponse.json({ total, capped: false, moods, aiCategories });
      }
      // The split ignores the mood filter so every slice stays visible; the total honours it.
      const withoutMood = new URLSearchParams(query);
      withoutMood.delete("mood");
      const [{ total, capped }, moods, aiCategories] = await Promise.all([
        countCapped(type, query, scope),
        moodBreakdown(type, withoutMood, scope, COUNT_CAP), // the newest COUNT_CAP matches, as before: keeps client calls fast
        categories ? categoryBreakdown(keyId, type, categories) : null,
      ]);
      return NextResponse.json({ total, capped, moods, ...(aiCategories ? { aiCategories } : {}) });
    }

    const size = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(query.get("size")) || DEFAULT_PAGE_SIZE));
    const requestedPage = Math.max(1, Number(query.get("page")) || 1);
    const aiCategory = categories ? await effectiveCategoryFilter(keyId, query.get("aiCategory")) : query.get("aiCategory");

    let total: number, capped = false, items: MediaItem[];
    if (manualLabel) {
      const result = await labelPage(keyId, type, manualLabel, query, scope, { limit: size, offset: (requestedPage - 1) * size }, categories ? aiCategory : null);
      total = result.total;
      items = await fetchItemsByCode(type, result.codes);
    } else if (aiCategory) {
      // Category pages come from the stored labels, combined with any other filters in the source database.
      if (!categories) return NextResponse.json({ error: "Kunci ini tidak memakai kategorisasi AI" }, { status: 400 });
      const result = await categoryPage(keyId, type, aiCategory, query, scope, { limit: size, offset: (requestedPage - 1) * size });
      total = result.total;
      items = await fetchItemsByCode(type, result.codes);
    } else {
      ({ total, capped } = await countCapped(type, query, scope));
      const lastPage = Math.max(1, Math.ceil(total / size));
      items = await listItems(type, query, scope, { limit: size, offset: (Math.min(requestedPage, lastPage) - 1) * size });
    }

    const pages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(requestedPage, pages);
    const codes = items.map((i) => i.code);
    const [labels, matches, imageMatches, manual] = await Promise.all([
      categories ? classificationsFor(keyId, type, codes, categories) : null,
      matchedKeywords(type, codes, scope.keywords),
      // Items let in by their images' text or video's speech: those keywords too (else such an item names none).
      imageKeywordMatches(type, codes, scope.keywords),
      labelChoices ? itemLabelsFor(keyId, type, codes, labelChoices) : null,
    ]);
    return NextResponse.json({ page, pages, size, total, capped, items: items.map((item) => {
      const inText = matches.get(item.code) ?? [];
      const inImages = onlyInImages(inText, imageMatches.get(item.code) ?? []);
      return toPublic(analysisForPlan({ ...item, matchedKeywords: inText, imageKeywords: inImages }, analysis), type, labels, manual);
    }) });
  } catch (e) {
    return sourceErrorResponse(e, `v1/${type}`);
  }
});

/** Breakdowns cover this many days when the request gives no start: counting a long keyword list's whole history is slow. */
const DEFAULT_BREAKDOWN_DAYS = 30;

/** The request with `from` set to DEFAULT_BREAKDOWN_DAYS ago (Jakarta date) when it has neither `from` nor `since`. */
function withDefaultFrom(query: URLSearchParams) {
  if (query.get("from") || query.get("since")) return query;
  const range = new URLSearchParams(query);
  range.set("from", new Date(Date.now() - (DEFAULT_BREAKDOWN_DAYS - 1) * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }));
  return range;
}

/** API shape of an item; `classification` is present (possibly null) only for keys with AI categorisation, `labels` and
 *  `manualLabel` only for keys with label choices. */
function toPublic({ code, ...item }: MediaItem, type: MediaType, labels: Awaited<ReturnType<typeof classificationsFor>> | null, manual: Awaited<ReturnType<typeof itemLabelsFor>> | null) {
  // `mood` is the post's emotion (social) or the article's sentiment (online); `sentiment` is the same as negative/neutral/positive.
  return { id: code, type, ...item, sentiment: sentimentOf(item.mood), ...(labels ? { classification: labels.get(code) ?? null } : {}), ...(manual ? { manualLabel: firstManualLabel(manual.get(code) ?? []), labels: (manual.get(code) ?? []).map(({ label, source, score }) => ({ label, source, score })) } : {}) };
}
