// What the media worker draws from an image's key text: calls to action, narrative keys, numeric claims
// (src/lib/mediaVisual.ts), and which projects the image matches by its text (MediaLink.imageKeys). The last one lets a
// post whose caption doesn't name a project keyword ("😡😡" under a poster saying "...Polri...") count for that project:
// the source-database queries of a project include those codes (withImageCodes → bank/query.ts scopeConditions).
import { parseKeyScope, type KeyScope } from "@/lib/media/keyScope";
import type { MatchSets } from "@/lib/media/matchSet";
import type { MediaType } from "@/lib/media/types";
import { detectActionCall, keyText, mergeKeyText, narrativeKey, numericClaims, speechLines, splitJoinedText, type OcrLine } from "@/lib/mediaVisual";
import { wordFreq } from "./wordFrequencies";
import { keywordQuery } from "../bank/query";
import { searchableKeywords } from "../bank/socialMetadata";
import { imageSearchText, parseSearch } from "@/lib/media/searchQuery";
import { sharedCache } from "../bank/cache";
import { prisma } from "../db";
import { RETENTION_DAYS } from "./projects";
import { matchSets, usesMatches } from "../projectMatches";

/** Bump when the rules in mediaVisual.ts change: analysed images are re-derived in the background. */
export const TEXT_RULES_VERSION = 4; // 2: words OCR ran together split (word-frequencies.txt); calls to action need a call word. 3: Roman numerals in splits. 4: status bar, app screens, outlet names, view counts; claims without views/speeds/3T/Rp 0
const DERIVE_BATCH = 1000;

type Project = { id: string; query: string };

/** Projects with keywords and their full-text query (the same one the source database uses for captions). */
async function keywordProjects(): Promise<Project[]> {
  const keys = await prisma.project.findMany({ where: { revokedAt: null }, select: { id: true, keywords: true } });
  return keys.map((k) => ({ id: k.id, query: keywordQuery(k.keywords) })).filter((p) => p.query);
}

/** Projects whose keywords appear in one text ('indonesian' stemming, like post_content_tsv in the source database). */
async function matchingProjects(text: string, projects: Project[]) {
  if (!text || !projects.length) return [];
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM unnest(${projects.map((p) => p.id)}::text[], ${projects.map((p) => p.query)}::text[]) AS p(id, q)
    WHERE to_tsvector('indonesian', ${text}) @@ to_tsquery('indonesian', p.q)`;
  return rows.map((r) => r.id);
}

/** Derived signals and project matches for one analysed image; its links get the matched projects. The speech of its
 *  video (if transcribed) adds calls to action and claims; the narrative key stays the image's own message. */
export async function applyTextSignals(assetId: string, keyText: string, projects?: Project[], transcript?: string | null) {
  const speech = speechLines(transcript);
  const action = detectActionCall(keyText) ?? (speech ? detectActionCall(speech) : null);
  const claims = [...new Set([...numericClaims(keyText), ...(speech ? numericClaims(speech) : [])])].slice(0, 8);
  await prisma.mediaAsset.update({
    where: { id: assetId },
    data: { actionCall: action ?? undefined, narrative: narrativeKey(keyText), claims, textRules: TEXT_RULES_VERSION },
  });
  if (action === null) await prisma.$executeRaw`UPDATE "MediaAsset" SET "actionCall" = NULL WHERE id = ${assetId} AND "actionCall" IS NOT NULL`;
  const all = projects ?? await keywordProjects();
  await linkProjects(assetId, [...new Set([...await matchingProjects(keyText, all), ...(speech ? await matchingProjects(speech, all) : [])])]);
}

/** A video's speech arrived: its poster image's signals and projects are derived again with it. */
export async function applyTranscript(assetId: string, transcript: string) {
  const a = await prisma.mediaAsset.findUnique({ where: { id: assetId }, select: { keyText: true } });
  await applyTextSignals(assetId, a?.keyText ?? "", undefined, transcript);
}

async function linkProjects(assetId: string, matched: string[]) {
  if (!matched.length) return;
  await prisma.$executeRaw`UPDATE "MediaLink" SET
    "imageKeys" = ARRAY(SELECT DISTINCT unnest("imageKeys" || ${matched}::text[])),
    keys = ARRAY(SELECT DISTINCT unnest(keys || ${matched}::text[]))
    WHERE "assetId" = ${assetId}`;
}

/** The key text of OCR lines (see keyText), with words OCR ran together split ("RESMIMUNDUR" → "RESMI MUNDUR"). */
export function computeKeyText(lines: OcrLine[], context: string | null) {
  const { words, total } = wordFreq();
  return keyText(lines.map((l) => ({ ...l, t: splitJoinedText(l.t, words, total) })), context);
}

/** Analysed images derived with older rules (or before this existed): their key text is rebuilt from the stored OCR
 *  lines and their signals derived again, a batch per tick. Returns how many were done. */
export async function refreshTextSignals() {
  const rows = await prisma.mediaAsset.findMany({
    where: { status: "done", textRules: { lt: TEXT_RULES_VERSION } }, select: { id: true, keyText: true, ocrLines: true, context: true, transcript: true },
    orderBy: { analyzedAt: "desc" }, take: DERIVE_BATCH,
  });
  if (!rows.length) return 0;
  const projects = await keywordProjects();
  for (const r of rows) {
    let text = r.keyText ?? "";
    if (Array.isArray(r.ocrLines)) {
      const key = computeKeyText(r.ocrLines as OcrLine[], r.context);
      text = key.text;
      await prisma.mediaAsset.update({ where: { id: r.id }, data: { keyText: key.text, keyWords: key.words } });
    }
    await applyTextSignals(r.id, text, projects, r.transcript);
  }
  return rows.length;
}

/** A project's scope changed (or it is new): match its keywords against every stored image text again. */
export async function rematchProject(keyId: string, keywords: string[]) {
  await prisma.$executeRaw`UPDATE "MediaLink" SET "imageKeys" = array_remove("imageKeys", ${keyId}) WHERE ${keyId} = ANY("imageKeys")`;
  const query = keywordQuery(keywords);
  if (!query) return;
  await prisma.$executeRaw`UPDATE "MediaLink" l SET
      "imageKeys" = array_append(l."imageKeys", ${keyId}),
      keys = CASE WHEN ${keyId} = ANY(l.keys) THEN l.keys ELSE array_append(l.keys, ${keyId}) END
    FROM "MediaAsset" a
    WHERE a.id = l."assetId" AND ((a."keyWords" > 0 AND to_tsvector('indonesian', a."keyText") @@ to_tsquery('indonesian', ${query}))
      OR (a.transcript <> '' AND to_tsvector('indonesian', a.transcript) @@ to_tsquery('indonesian', ${query})))`;
}

/**
 * For each item code, the keywords its images' text or its video's speech mention (the same rules as rematchProject,
 * which lets such items into a project's scope), in the keywords' order. Never fails: an empty map without the media
 * tables.
 */
export async function imageKeywordMatches(type: MediaType, codes: string[], keywords: string[]): Promise<Map<string, string[]>> {
  const searchable = searchableKeywords(keywords);
  if (!codes.length || !searchable.length) return new Map();
  try {
    const rows = await prisma.$queryRaw<{ code: string; matched: string[] }[]>`
      WITH texts AS MATERIALIZED (
        SELECT l.code,
          CASE WHEN a."keyWords" > 0 THEN to_tsvector('indonesian', a."keyText") END key_text,
          CASE WHEN a.transcript <> '' THEN to_tsvector('indonesian', a.transcript) END speech
        FROM "MediaLink" l JOIN "MediaAsset" a ON a.id = l."assetId"
        WHERE l.type = ${type} AND l.code = ANY(${codes}::text[]) AND NOT a.placeholder AND (a."keyWords" > 0 OR a.transcript <> ''))
      SELECT m.code, array_agg(m.keyword ORDER BY m.position) matched FROM (
        SELECT DISTINCT texts.code, k.keyword, k.position
        FROM texts CROSS JOIN unnest(${searchable.map((e) => e.keyword)}::text[], ${searchable.map((e) => e.query)}::text[]) WITH ORDINALITY AS k(keyword, query, position)
        WHERE texts.key_text @@ to_tsquery('indonesian', k.query) OR texts.speech @@ to_tsquery('indonesian', k.query)) m
      GROUP BY m.code`;
    return new Map(rows.map((r) => [r.code, r.matched]));
  } catch {
    return new Map();
  }
}

// ── For the source-database queries of a project ──────────────────────────────────────────────────────────────────────

const codesCache = sharedCache<MatchSets>("media.imageCodes", { ttlMs: 60_000, maxEntries: 200, staleWhileRevalidate: true });

/**
 * Item codes a project matches only through image text (within the retention period). An outlet's default picture
 * (placeholder: the same image on many of its articles) does not count: its text says nothing about the article, and a
 * banner reading "POLISI" let every article carrying it into the scope.
 */
export function imageCodesFor(keyId: string): Promise<MatchSets> {
  return codesCache(keyId, async () => {
    const since = new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString().slice(0, 23);
    // Oldest first with their publish time as the source writes it (Jakarta wall clock), like the stored keyword matches
    // (lib/media/matchSet.ts); MediaLink keeps the real instant (UTC).
    const rows = await prisma.$queryRaw<{ type: MediaType; code: string; at: string }[]>`
      SELECT l.type, l.code, to_char(min(l."publishedAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD"T"HH24:MI:SS') at
      FROM "MediaLink" l JOIN "MediaAsset" a ON a.id = l."assetId"
      WHERE ${keyId} = ANY(l."imageKeys") AND l."publishedAt" >= ${since}::timestamp AND NOT a.placeholder
      GROUP BY l.type, l.code ORDER BY at`;
    const out: MatchSets = {};
    for (const r of rows) {
      const set = (out[r.type] ??= { coverFrom: since.slice(0, 10), codes: [], at: [] });
      set.codes.push(r.code);
      set.at.push(r.at);
    }
    return out;
  });
}

/** A project's scope plus the items it matches by image text. Never fails: without the media tables it is the plain scope. */
export async function withImageCodes(keyId: string | null | undefined, scope: KeyScope): Promise<KeyScope> {
  if (!keyId || !scope.keywords.length) return scope;
  let out = scope;
  try {
    const imageCodes = await imageCodesFor(keyId);
    if (imageCodes.social?.codes.length || imageCodes.online?.codes.length) out = { ...out, imageCodes };
  } catch { /* plain scope */ }
  // A long keyword list: its matches stored ahead of time, once ready (server/projectMatches.ts).
  if (usesMatches(scope.keywords)) {
    try {
      const matched = await matchSets(keyId, scope.keywords);
      if (matched.social || matched.online) out = { ...out, matched };
    } catch (e) {
      // Searches as before (slow for a long list): logged, so a broken lookup does not go unnoticed.
      console.warn(`[matches] ${keyId}: hasil tersimpan tidak bisa dibaca: ${(e as Error).message.slice(-200)}`);
    }
  }
  return out;
}

/** Same, from a stored key row. */
export const scopeWithImages = (key: { id: string; scope: unknown; keywords: string[] }) => withImageCodes(key.id, parseKeyScope(key.scope, key.keywords));

const searchCache = sharedCache<Partial<Record<MediaType, string[]>>>("media.imageSearch", { ttlMs: 60_000, maxEntries: 200, staleWhileRevalidate: true });
/** Most items an image-text search adds to a source query. */
const SEARCH_CODES = 2000;

/** Item codes whose image text matches a search (the same "a OR b" terms and 'indonesian' stemming as captions). */
export function imageSearchCodes(terms: string[]) {
  return searchCache(terms.join("\u0001"), async () => {
    if (!terms.length) return {};
    const since = new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString().slice(0, 23);
    const rows = await prisma.$queryRaw<{ type: MediaType; code: string }[]>`
      SELECT DISTINCT l.type, l.code, l."publishedAt" FROM "MediaLink" l JOIN "MediaAsset" a ON a.id = l."assetId"
      WHERE (a."keyWords" > 0 OR a.transcript <> '') AND l."publishedAt" >= ${since}::timestamp
        AND EXISTS (SELECT 1 FROM unnest(${terms}::text[]) t WHERE to_tsvector('indonesian', concat_ws(' ', a."keyText", a.transcript)) @@ plainto_tsquery('indonesian', t))
      ORDER BY l."publishedAt" DESC LIMIT ${SEARCH_CODES}`;
    const out: Partial<Record<MediaType, string[]>> = {};
    for (const r of rows) (out[r.type] ??= []).push(r.code);
    return out;
  });
}

/** A scope plus the items whose image text matches the request's search; unchanged without a search. */
export async function withImageSearch(scope: KeyScope, q: string | null): Promise<KeyScope> {
  const terms = q?.trim() ? imageSearchText(parseSearch(q.trim())) : [];
  if (!terms.length) return scope;
  try {
    const imageSearch = await imageSearchCodes(terms);
    return imageSearch.social?.length || imageSearch.online?.length ? { ...scope, imageSearch } : scope;
  } catch {
    return scope;
  }
}

/** Longest image text added to an item for AI categorisation and the daily summary. */
const AI_IMAGE_CHARS = 600;

/** Key text of each item's images and the speech of its video (in position order, each line once), for the AI: the message of a meme or poster
 *  whose caption is empty or only emojis. Empty map when nothing was analysed. */
export async function imageTextFor(type: MediaType, codes: string[]): Promise<Map<string, string>> {
  if (!codes.length) return new Map();
  try {
    const rows = await prisma.$queryRaw<{ code: string; text: string }[]>`
      SELECT l.code, string_agg(concat_ws(E'\\n', nullif(a."keyText", ''), nullif(a.transcript, '')), E'\\n' ORDER BY l.position) text
      FROM "MediaLink" l JOIN "MediaAsset" a ON a.id = l."assetId"
      WHERE l.type = ${type} AND l.code = ANY(${codes}::text[]) AND (a."keyWords" > 0 OR a.transcript <> '') AND NOT a.placeholder
      GROUP BY l.code`;
    return new Map(rows.map((r) => [r.code, mergeKeyText([r.text]).slice(0, AI_IMAGE_CHARS)]));
  } catch {
    return new Map();
  }
}
