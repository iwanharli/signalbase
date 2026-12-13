// Media visual page: analysed images from the Signalbase database (MediaAsset / MediaLink, filled by the media worker),
// optionally one project's (MediaLink.keys, tagged by the worker; no source-database query per request).
// Two views: per post (default; a post's images together, text and tags merged) and per image (follow one picture).
import { Prisma } from "@prisma/client";
import type { MediaItem, MediaType } from "@/lib/media/types";
import {
  formatVisualCursor, mergeKeyText, mergeTags, NARRATIVE_MIN_POSTS, VISUAL_PAGE_SIZE,
  type VisualAlert, type VisualAsset, type VisualCursor, type VisualFailures, type VisualKind, type VisualPost, type VisualResponse, type VisualTwin, type VisualView, type VisualWorker,
} from "@/lib/mediaVisual";
import { fetchItemsByCode } from "../bank";
import { sharedCache } from "../bank/cache";
import { prisma } from "../db";
import { projectReady } from "./projects";

export type VisualQuery = {
  view: VisualView; days: number; kind: VisualKind | null; tag: string | null; sensitive: boolean; text: "with" | "without" | null; q: string; after: VisualCursor | null;
  /** Calls to action only; numeric claims only; one shared narrative (its key). */
  action: boolean; claims: boolean; narrative: string | null;
  /** Text in a script the OCR can't read (Arabic, Cyrillic, Chinese…). */
  unread: boolean;
};
type Page = Omit<VisualResponse, "days" | "worker">;

const USES_SHOWN = 3;
/** Same as the worker's: a failed image is tried this many times. */
const MAX_ATTEMPTS = 3;
const TYPE_OF: Record<VisualKind, MediaType> = { news: "online", x_photo: "social", x_video: "social", youtube: "social", instagram: "social", threads: "social" };

// The page re-asks while someone scrolls or changes a filter; a minute is fresh enough for media that arrive every few minutes.
const cache = sharedCache<Page>("media.visual", { ttlMs: 60_000, maxEntries: 300, staleWhileRevalidate: true });
// The summary depends only on period, kind and project, not on tag/text/search/page/view: shared by every combination.
type Summary = Omit<VisualResponse["stats"], "pending" | "syncing">;
const summaryCache = sharedCache<Summary>("media.visual.summary", { ttlMs: 2 * 60_000, maxEntries: 100, staleWhileRevalidate: true });

export function visualPage(query: VisualQuery, keyId: string | null) {
  return cache(JSON.stringify([query, keyId]), () => load(query, keyId));
}

export async function workerStatus(): Promise<VisualWorker> {
  const w = await prisma.mediaWorkerState.findUnique({ where: { id: "main" } });
  return w ? { heartbeatAt: w.heartbeatAt.toISOString(), serviceOk: w.serviceOk, lastError: w.lastError, lastTick: (w.lastTick as { analyzed: number; ms: number } | null) ?? null } : null;
}

const where = (parts: Prisma.Sql[]) => Prisma.join(parts, " AND ");
/** Frames of a video (X/Reel "#t=25%", YouTube hq1–hq3): part of their post (gallery, text, search), but not counted or
 *  listed as images of their own, so one video is one image in the counts and the image view. */
const NOT_FRAME = Prisma.sql`a.url !~ '(#t=[0-9]+%|/vi/[^/]+/hq[123][.]jpg)$'`;

/** SQL conditions: on the link (period, project), on the image (shown at all) and the filters an image must match. */
function conditions(query: VisualQuery, keyId: string | null) {
  const since = new Date(Date.now() - query.days * 86_400_000);
  // publishedAt is a timestamp without zone holding UTC (Prisma); a Date parameter in raw SQL is converted with the
  // session time zone, so the bound is sent as UTC text.
  const link = [Prisma.sql`l."publishedAt" >= ${since.toISOString().slice(0, 23)}::timestamp`];
  if (keyId) link.push(Prisma.sql`${keyId} = ANY(l.keys)`);
  // An outlet's default picture says nothing about the article (MediaAsset.placeholder).
  const shown = [Prisma.sql`a.status = 'done'`, Prisma.sql`NOT a.placeholder`];
  if (query.kind) shown.push(Prisma.sql`a.kind = ${query.kind}`);
  const match: Prisma.Sql[] = [];
  if (query.tag) match.push(Prisma.sql`${query.tag} = ANY(a."tagList")`);
  if (query.sensitive) match.push(Prisma.sql`cardinality(a.sensitive) > 0`);
  // "Ada teks"/"Tanpa teks" and the search use the key text: app chrome, camera stamps and caption repeats left out.
  // Speech of a video counts as text of its poster image.
  if (query.text) match.push(query.text === "with" ? Prisma.sql`(a."keyWords" > 0 OR a.transcript <> '')` : Prisma.sql`(a."keyWords" = 0 AND coalesce(a.transcript, '') = '')`);
  if (query.q) {
    const like = `%${query.q.replace(/[%_\\]/g, "\\$&")}%`;
    match.push(Prisma.sql`(a."keyText" ILIKE ${like} OR a.transcript ILIKE ${like})`);
  }
  if (query.action) match.push(Prisma.sql`a."actionCall" IS NOT NULL`);
  if (query.unread) match.push(Prisma.sql`a."unreadText"`);
  if (query.claims) match.push(Prisma.sql`cardinality(a.claims) > 0`);
  if (query.narrative) match.push(Prisma.sql`a.narrative = ${query.narrative}`);
  return { link, shown, match };
}

async function load(query: VisualQuery, keyId: string | null): Promise<Page> {
  const cond = conditions(query, keyId);
  const [page, summary, pending, syncing] = await Promise.all([
    query.view === "narrative" ? narrativePage(cond) : query.view === "post" ? postPage(query, cond) : imagePage(query, cond),
    summaryCache(JSON.stringify([query.days, query.kind, keyId]), async () => {
      // One pass over the distinct images of the period, then counts and tags from that set.
      const [row] = await prisma.$queryRaw<(Summary & { tags: Summary["tags"] | null })[]>`
        WITH ids AS (SELECT DISTINCT l."assetId" id FROM "MediaLink" l WHERE ${where(cond.link)}),
             a AS (SELECT a."keyWords", a.sensitive, a."tagList" FROM "MediaAsset" a JOIN ids ON ids.id = a.id WHERE ${where([...cond.shown, NOT_FRAME])})
        SELECT (SELECT count(*)::int FROM a) total, (SELECT count(*)::int FROM a WHERE "keyWords" > 0) "withText",
               (SELECT count(*)::int FROM a WHERE cardinality(sensitive) > 0) sensitive,
               (SELECT json_agg(t ORDER BY t.n DESC) FROM (SELECT tag, count(*)::int n FROM a, unnest("tagList") tag GROUP BY tag ORDER BY n DESC LIMIT 12) t) tags`;
      // Images that couldn't be read, by cause: the same period and source, any status but done/pending.
      const kind = query.kind ? Prisma.sql`AND a.kind = ${query.kind}` : Prisma.empty;
      const [f] = await prisma.$queryRaw<VisualFailures[]>`
        WITH ids AS (SELECT DISTINCT l."assetId" id FROM "MediaLink" l WHERE ${where(cond.link)}),
             a AS (SELECT a.status, a.attempts, coalesce(a.error, '') e FROM "MediaAsset" a JOIN ids ON ids.id = a.id WHERE a.status IN ('failed', 'gone') AND ${NOT_FRAME} ${kind})
        SELECT count(*)::int total,
               count(*) FILTER (WHERE e ~ 'HTTP 404|HTTP 410')::int removed,
               count(*) FILTER (WHERE e ~ 'HTTP 40[13]')::int refused,
               count(*) FILTER (WHERE e ~* 'timed out|timeout|reset|refused|Name or service|HTTP 5')::int timeout,
               count(*) FILTER (WHERE status = 'failed' AND attempts < ${MAX_ATTEMPTS})::int retrying,
               count(*) FILTER (WHERE NOT e ~* 'HTTP 40[134]|HTTP 410|timed out|timeout|reset|refused|Name or service|HTTP 5')::int other
        FROM a`;
      return { total: row.total, withText: row.withText, sensitive: row.sensitive, tags: row.tags ?? [], failed: f };
    }),
    prisma.mediaAsset.count({ where: { status: { in: ["pending", "failed"] }, attempts: { lt: MAX_ATTEMPTS } } }),
    keyId ? projectReady(keyId).then((ready) => !ready) : Promise.resolve(false),
  ]);
  return { ...page, view: query.view, stats: { ...summary, pending, syncing } };
}

type AssetRow = { id: string; url: string; kind: VisualKind; width: number | null; height: number | null; tags: VisualAsset["tags"] | null;
  sensitive: string[]; ocrText: string | null; ocrWords: number; keyText: string | null; twinGroup: string | null; usedBy: number;
  actionCall: VisualAsset["actionCall"]; narrative: string | null; claims: string[]; unreadText: boolean;
  transcript: string | null; transcriptLang: string | null };

const toAsset = (r: AssetRow, twins: Map<string | null, number>): Omit<VisualAsset, "uses" | "lastSeen"> => ({
  id: r.id, url: r.url, kind: r.kind, width: r.width, height: r.height, tags: r.tags ?? [], sensitive: r.sensitive,
  ocrText: r.ocrText ?? "", ocrWords: r.ocrWords, keyText: r.keyText ?? "", usedBy: r.usedBy, twins: r.twinGroup ? twins.get(r.twinGroup) ?? 0 : 0,
  actionCall: r.actionCall ?? null, narrative: r.narrative, claims: r.claims ?? [], unreadText: r.unreadText,
  transcript: r.transcript || null, transcriptLang: r.transcript ? r.transcriptLang : null,
});

/** Re-shared pictures: other images in the same near-duplicate group (twins.ts), anywhere in the store. */
async function twinCounts(groups: (string | null)[]) {
  const g = [...new Set(groups.filter((x): x is string => !!x))];
  const rows = g.length ? await prisma.mediaAsset.groupBy({ by: ["twinGroup"], where: { twinGroup: { in: g }, placeholder: false }, _count: { _all: true } }) : [];
  return new Map<string | null, number>(rows.map((t) => [t.twinGroup, t._count._all - 1]));
}

/** The posts/articles behind (type, code) pairs, for cards, the detail list and the post modal. */
async function itemsFor(refs: { type: MediaType; code: string }[]) {
  const items = new Map<string, MediaItem>();
  for (const type of ["social", "online"] as const) {
    const codes = [...new Set(refs.filter((r) => r.type === type).map((r) => r.code))];
    if (codes.length) for (const it of await fetchItemsByCode(type, codes)) items.set(`${type}:${it.code}`, it);
  }
  return items;
}

async function imagePage(query: VisualQuery, cond: ReturnType<typeof conditions>): Promise<Pick<Page, "items" | "posts" | "narratives" | "hasMore" | "next">> {
  // Keyset paging on (newest use, id): new images arriving while scrolling don't shift later pages.
  const after = query.after ? Prisma.sql`HAVING (max(l."publishedAt"), a.id) < (${query.after.ts}::timestamp, ${query.after.id})` : Prisma.empty;
  const rows = await prisma.$queryRaw<(AssetRow & { lastSeen: Date; lastSeenTs: string; uses: { type: MediaType; code: string; source: string; publishedAt: string }[] })[]>`
    SELECT a.id, a.url, a.kind, a.width, a.height, a.tags, a.sensitive, a."ocrText", a."ocrWords", a."keyText", a."twinGroup", a."actionCall", a.narrative, a.claims, a."unreadText", a.transcript, a."transcriptLang",
           count(*)::int "usedBy", max(l."publishedAt") "lastSeen", to_char(max(l."publishedAt"), 'YYYY-MM-DD"T"HH24:MI:SS.US') "lastSeenTs",
           (array_agg(json_build_object('type', l.type, 'code', l.code, 'source', l.source, 'publishedAt', l."publishedAt") ORDER BY l."publishedAt" DESC))[1:${USES_SHOWN}] uses
    FROM "MediaAsset" a JOIN "MediaLink" l ON l."assetId" = a.id
    WHERE ${where([...cond.link, ...cond.shown, ...cond.match, NOT_FRAME])}
    GROUP BY a.id ${after} ORDER BY "lastSeen" DESC, a.id DESC LIMIT ${VISUAL_PAGE_SIZE + 1}`;
  const page = rows.slice(0, VISUAL_PAGE_SIZE);
  const [twins, items] = await Promise.all([twinCounts(page.map((r) => r.twinGroup)), itemsFor(page.flatMap((r) => r.uses))]);
  const last = page.at(-1);
  return {
    posts: [], narratives: [],
    hasMore: rows.length > VISUAL_PAGE_SIZE,
    next: rows.length > VISUAL_PAGE_SIZE && last ? formatVisualCursor({ ts: last.lastSeenTs, id: last.id }) : null,
    items: page.map((r) => ({
      ...toAsset(r, twins), lastSeen: new Date(r.lastSeen).toISOString(),
      uses: r.uses.map((u) => ({ ...u, type: u.type ?? TYPE_OF[r.kind], publishedAt: new Date(u.publishedAt).toISOString(), item: items.get(`${u.type}:${u.code}`) ?? null })),
    })),
  };
}

async function postPage(query: VisualQuery, cond: ReturnType<typeof conditions>): Promise<Pick<Page, "items" | "posts" | "narratives" | "hasMore" | "next">> {
  // Posts with at least one shown image that matches the filters, newest first; keyset on (published, type:code).
  const after = query.after ? Prisma.sql`AND (l."publishedAt", l.type || ':' || l.code) < (${query.after.ts}::timestamp, ${query.after.id})` : Prisma.empty;
  const posts = await prisma.$queryRaw<{ type: MediaType; code: string; source: string; publishedAt: Date; ts: string; k: string }[]>`
    SELECT DISTINCT l.type, l.code, l.source, l."publishedAt", to_char(l."publishedAt", 'YYYY-MM-DD"T"HH24:MI:SS.US') ts, l.type || ':' || l.code k
    FROM "MediaLink" l JOIN "MediaAsset" a ON a.id = l."assetId"
    WHERE ${where([...cond.link, ...cond.shown, ...cond.match])} ${after}
    ORDER BY l."publishedAt" DESC, k DESC LIMIT ${VISUAL_PAGE_SIZE + 1}`;
  const page = posts.slice(0, VISUAL_PAGE_SIZE);
  if (!page.length) return { items: [], posts: [], narratives: [], hasMore: false, next: null };

  // Every shown image of those posts (a post shows all its images, the matching ones first), and how widely each is used.
  const keys = page.map((p) => p.k);
  const match = cond.match.length ? where(cond.match) : Prisma.sql`true`;
  const images = await prisma.$queryRaw<(AssetRow & { type: MediaType; code: string; position: number; matched: boolean })[]>`
    SELECT l.type, l.code, l.position, (${match}) matched,
           a.id, a.url, a.kind, a.width, a.height, a.tags, a.sensitive, a."ocrText", a."ocrWords", a."keyText", a."twinGroup", a."actionCall", a.narrative, a.claims, a."unreadText", a.transcript, a."transcriptLang",
           (SELECT count(*)::int FROM "MediaLink" u WHERE u."assetId" = a.id) "usedBy"
    FROM "MediaLink" l JOIN "MediaAsset" a ON a.id = l."assetId"
    WHERE (l.type || ':' || l.code) = ANY(${keys}) AND ${where(cond.shown)}
    ORDER BY l.position`;
  const [twins, items] = await Promise.all([twinCounts(images.map((r) => r.twinGroup)), itemsFor(page)]);

  const last = page.at(-1)!;
  return {
    items: [], narratives: [],
    hasMore: posts.length > VISUAL_PAGE_SIZE,
    next: posts.length > VISUAL_PAGE_SIZE ? formatVisualCursor({ ts: last.ts, id: last.k }) : null,
    posts: page.map((p): VisualPost => {
      const imgs = images.filter((i) => i.type === p.type && i.code === p.code)
        .map((i) => ({ ...toAsset(i, twins), position: i.position, matched: i.matched, uses: [], lastSeen: new Date(p.publishedAt).toISOString() }))
        .sort((a, b) => Number(b.matched) - Number(a.matched) || a.position - b.position);
      return {
        key: p.k, type: p.type, code: p.code, source: p.source, publishedAt: new Date(p.publishedAt).toISOString(),
        item: items.get(p.k) ?? null, images: imgs,
        keyText: mergeKeyText(imgs.map((i) => i.keyText)), tags: mergeTags(imgs.map((i) => i.tags)),
        sensitive: [...new Set(imgs.flatMap((i) => i.sensitive))],
        actionCall: imgs.find((i) => i.actionCall)?.actionCall ?? null, claims: [...new Set(imgs.flatMap((i) => i.claims))].slice(0, 8), unreadText: imgs.some((i) => i.unreadText),
        transcript: imgs.find((i) => i.transcript)?.transcript ?? null, transcriptLang: imgs.find((i) => i.transcript)?.transcriptLang ?? null,
        narratives: [...new Set(imgs.map((i) => i.narrative).filter((n): n is string => !!n))],
        twins: Math.max(0, ...imgs.map((i) => i.twins)), sharedElsewhere: Math.max(0, ...imgs.map((i) => i.usedBy - 1)),
      };
    }),
  };
}

const TWINS_SHOWN = 24;

/** Other images in the same near-duplicate group as `id`, newest use first, each with the post/article using it. */
/** Similar images of one image; with a project, only when that image is in it and only twins used in it. */
export async function twinsOf(id: string, keyId: string | null = null): Promise<{ total: number; twins: VisualTwin[] }> {
  const me = await prisma.mediaAsset.findUnique({ where: { id }, select: { twinGroup: true } });
  if (!me?.twinGroup) return { total: 0, twins: [] };
  if (keyId && !(await prisma.mediaLink.findFirst({ where: { assetId: id, keys: { has: keyId } }, select: { assetId: true } }))) return { total: 0, twins: [] };
  const inKey = keyId ? Prisma.sql`AND ${keyId} = ANY(l.keys)` : Prisma.empty;
  const rows = await prisma.$queryRaw<{ id: string; url: string; kind: VisualKind; width: number | null; height: number | null; type: MediaType; code: string; source: string; publishedAt: Date }[]>`
    SELECT DISTINCT ON (a.id) a.id, a.url, a.kind, a.width, a.height, l.type, l.code, l.source, l."publishedAt"
    FROM "MediaAsset" a JOIN "MediaLink" l ON l."assetId" = a.id
    WHERE a."twinGroup" = ${me.twinGroup} AND a.id <> ${id} AND a.status = 'done' AND NOT a.placeholder ${inKey}
    ORDER BY a.id, l."publishedAt" DESC`;
  rows.sort((a, b) => +b.publishedAt - +a.publishedAt);
  const shown = rows.slice(0, TWINS_SHOWN);
  const items = await itemsFor(shown);
  return {
    total: rows.length,
    twins: shown.map((r) => ({ id: r.id, url: r.url, kind: r.kind, width: r.width, height: r.height,
      use: { type: r.type, code: r.code, source: r.source, publishedAt: new Date(r.publishedAt).toISOString(), item: items.get(`${r.type}:${r.code}`) ?? null } })),
  };
}

export type ItemTwinGroups = { code: string; groups: { id: string; posts: number }[] };

/**
 * For each item asked about (in the key's scope), the near-duplicate groups of its analysed images and how many items in
 * the key's scope use each group: the same picture spread by many posts (v1 media twins).
 */
export async function itemTwinGroups(type: MediaType, codes: string[], keyId: string): Promise<ItemTwinGroups[]> {
  const rows = await prisma.$queryRaw<{ code: string; grp: string }[]>`
    SELECT DISTINCT l.code, a."twinGroup" AS grp FROM "MediaLink" l JOIN "MediaAsset" a ON a.id = l."assetId"
    WHERE l.type = ${type} AND l.code = ANY(${codes}::text[]) AND ${keyId} = ANY(l.keys)
      AND a."twinGroup" IS NOT NULL AND a.status = 'done' AND NOT a.placeholder`;
  const groups = [...new Set(rows.map((r) => r.grp))];
  const counts = groups.length ? await prisma.$queryRaw<{ grp: string; posts: number }[]>`
    SELECT a."twinGroup" AS grp, count(DISTINCT (l.type, l.code))::int AS posts FROM "MediaAsset" a JOIN "MediaLink" l ON l."assetId" = a.id
    WHERE a."twinGroup" = ANY(${groups}::text[]) AND ${keyId} = ANY(l.keys) AND NOT a.placeholder GROUP BY 1` : [];
  const postsOf = new Map(counts.map((c) => [c.grp, c.posts]));
  const byCode = new Map<string, string[]>();
  for (const r of rows) byCode.set(r.code, [...(byCode.get(r.code) ?? []), r.grp]);
  return [...byCode].map(([code, gs]) => ({ code, groups: gs.map((id) => ({ id, posts: postsOf.get(id) ?? 1 })) }));
}

/** Shared narratives of the period: the same message (narrative key) on images of several posts, most posts first. */
async function narrativePage(cond: ReturnType<typeof conditions>): Promise<Pick<Page, "items" | "posts" | "narratives" | "hasMore" | "next">> {
  const rows = await prisma.$queryRaw<{ key: string; posts: number; images: number; first: Date; last: Date; sample: string }[]>`
    SELECT a.narrative key, count(DISTINCT (l.type, l.code))::int posts, count(DISTINCT a.id)::int images,
           min(l."publishedAt") first, max(l."publishedAt") last, (array_agg(a.id ORDER BY l."publishedAt" DESC))[1] sample
    FROM "MediaLink" l JOIN "MediaAsset" a ON a.id = l."assetId"
    WHERE ${where([...cond.link, ...cond.shown, ...cond.match])} AND a.narrative IS NOT NULL
    GROUP BY a.narrative HAVING count(DISTINCT (l.type, l.code)) >= ${NARRATIVE_MIN_POSTS}
    ORDER BY posts DESC, last DESC LIMIT ${VISUAL_PAGE_SIZE}`;
  const samples = new Map((await prisma.mediaAsset.findMany({ where: { id: { in: rows.map((r) => r.sample) } }, select: { id: true, url: true, kind: true, width: true, height: true, keyText: true } })).map((a) => [a.id, a]));
  return {
    items: [], posts: [], hasMore: false, next: null,
    narratives: rows.flatMap((r) => {
      const a = samples.get(r.sample);
      return a ? [{ key: r.key, posts: r.posts, images: r.images, first: new Date(r.first).toISOString(), last: new Date(r.last).toISOString(),
        sample: { id: a.id, url: a.url, kind: a.kind as VisualKind, width: a.width, height: a.height, keyText: a.keyText ?? "" } }] : [];
    }),
  };
}

// ── Notifications (top-bar bell) ──────────────────────────────────────────────────────────────────────────────────────

/** What the bell lists from the last ALERT_HOURS: new calls to action, narratives that spread, sensitive images. */
export const ALERT_HOURS = 24;
const ALERTS_PER_KIND = 6;

/** The bell's items, newest first; `keyIds` limits them to those projects (users), null = the whole bank.
 *  The notifications page asks for a longer window (`hours`) and more of each kind (`perKind`). */
export async function mediaAlerts(keyIds: string[] | null, { hours = ALERT_HOURS, perKind = ALERTS_PER_KIND } = {}): Promise<VisualAlert[]> {
  if (keyIds && !keyIds.length) return [];
  const since = new Date(Date.now() - hours * 3_600_000).toISOString().slice(0, 23);
  const inKeys = keyIds ? Prisma.sql`AND l.keys && ${keyIds}::text[]` : Prisma.empty;
  const base = Prisma.sql`FROM "MediaLink" l JOIN "MediaAsset" a ON a.id = l."assetId"
    WHERE l."publishedAt" >= ${since}::timestamp AND a.status = 'done' AND NOT a.placeholder ${inKeys}`;
  const [actions, narratives, sensitive] = await Promise.all([
    prisma.$queryRaw<{ id: string; text: string; at: Date }[]>`
      SELECT a.id, coalesce(nullif(a."keyText", ''), a.transcript, '') text, max(l."publishedAt") at ${base} AND a."actionCall" IS NOT NULL
      GROUP BY a.id ORDER BY at DESC LIMIT ${perKind}`,
    prisma.$queryRaw<{ key: string; posts: number; at: Date }[]>`
      SELECT a.narrative key, count(DISTINCT (l.type, l.code))::int posts, max(l."publishedAt") at ${base} AND a.narrative IS NOT NULL
      GROUP BY a.narrative HAVING count(DISTINCT (l.type, l.code)) >= ${NARRATIVE_MIN_POSTS} ORDER BY at DESC LIMIT ${perKind}`,
    prisma.$queryRaw<{ id: string; tags: string[]; at: Date }[]>`
      SELECT a.id, a.sensitive tags, max(l."publishedAt") at ${base} AND cardinality(a.sensitive) > 0
      GROUP BY a.id ORDER BY at DESC LIMIT ${perKind}`,
  ]);
  const iso = (d: Date) => new Date(d).toISOString();
  return [
    ...actions.map((r): VisualAlert => ({ kind: "action", id: r.id, text: r.text.split("\n")[0].slice(0, 140), at: iso(r.at) })),
    ...narratives.map((r): VisualAlert => ({ kind: "narrative", id: r.key, text: r.key, posts: r.posts, at: iso(r.at) })),
    ...sensitive.map((r): VisualAlert => ({ kind: "sensitive", id: r.id, text: r.tags.join(", "), at: iso(r.at) })),
  ].sort((a, b) => b.at.localeCompare(a.at));
}
