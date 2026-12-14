// Counts and aggregates over the source database. All results are cached because the tables hold millions of rows.
import type { KeyScope } from "@/lib/media/keyScope";
import type { DailyCount, MediaType, MoodCount } from "@/lib/media/types";
import { sharedCache } from "./cache";
import { analyticsPool, bankPool, REQUEST_TIMEOUT_MS, withLongTimeout } from "./pool";
import { buildWhere, COLUMNS, filterKey, sourceChecks, storedItems } from "./query";

/** Upper bound for the fast (capped) count the public API returns with every list. */
export const COUNT_CAP = 10_000;

// Both counts are served stale while they refresh: a broad scope (e.g. "polri") takes 7–15 s (up to a minute when the
// analytics pool is busy), so after the first time nobody waits for a count again. The capped count answers the public
// API (KIPERMAS) on every list request.
const exactCountCache = sharedCache<number>("bank.exactCount", { ttlMs: 15 * 60_000, maxEntries: 300, staleWhileRevalidate: true });
const cappedCountCache = sharedCache<{ total: number; capped: boolean }>("bank.cappedCount", { ttlMs: 5 * 60_000, maxEntries: 300, staleWhileRevalidate: true });
// Kept 10 minutes and refreshed in the background (and warmed for every project): over every match, a broad scope takes
// 5-25 s (SLOG POLRI 30 days 21 s, all data 25 s; 26 Nov 2026), so only the first look waits.
const moodCache = sharedCache<MoodCount[]>("bank.mood", { ttlMs: 10 * 60_000, maxEntries: 200, staleWhileRevalidate: true });

/** Exact number of matches. Can take ~20 s on the full social table, so it gets a 90 s timeout. */
export function countExact(type: MediaType, params: URLSearchParams, scope: KeyScope) {
  // A project's stored matches are counted in Signalbase (may include the odd post the source marks as spam).
  const stored = !sourceChecks(params, scope) && storedItems(type, params, scope);
  if (stored) return Promise.resolve(stored.codes.length);
  return exactCountCache(filterKey(type, params, scope), () => {
    const { where, values } = buildWhere(type, params, scope);
    return withLongTimeout(REQUEST_TIMEOUT_MS, async (client) => {
      const { rows } = await client.query<{ n: string }>(`SELECT count(*) n FROM ${COLUMNS[type].from} WHERE ${where}`, values);
      return Number(rows[0].n);
    });
  });
}

/** Number of matches up to COUNT_CAP; `capped` is true when there are at least that many. Fast enough per API request. */
export function countCapped(type: MediaType, params: URLSearchParams, scope: KeyScope) {
  const stored = !sourceChecks(params, scope) && storedItems(type, params, scope);
  if (stored) return Promise.resolve({ total: Math.min(stored.codes.length, COUNT_CAP), capped: stored.codes.length >= COUNT_CAP });
  return cappedCountCache(filterKey(type, params, scope), async () => {
    const { where, values } = buildWhere(type, params, scope);
    const { rows } = await bankPool().query<{ n: number }>(
      `SELECT count(*)::int n FROM (SELECT 1 FROM ${COLUMNS[type].from} WHERE ${where} LIMIT ${COUNT_CAP}) t`, values);
    return { total: rows[0].n, capped: rows[0].n >= COUNT_CAP };
  });
}

/** Matches per emotion (social) or sentiment (online), over every match of the filters (not a sample: a sample of the newest
 *  posts only described the last few days of a broad range). Runs with a long timeout on its own connection, so a slow
 *  breakdown never takes the connections the item lists need. `sample` limits it to the newest matches instead: the public
 *  API keeps that (COUNT_CAP), since a client's own filter combinations would otherwise wait up to half a minute. */
export function moodBreakdown(type: MediaType, params: URLSearchParams, scope: KeyScope, sample?: number) {
  return moodCache(`${filterKey(type, params, scope)}|${sample ?? "all"}`, async () => {
    const c = COLUMNS[type];
    const { where, values } = buildWhere(type, params, scope);
    const labelled = `${c.mood} IS NOT NULL AND ${c.mood} <> ''`;
    const sql = sample
      ? `SELECT value, count(*)::int n FROM (
           SELECT lower(${c.mood}) value FROM ${c.from} WHERE ${where} ORDER BY ${c.timestamp} DESC LIMIT ${Math.floor(sample)}
         ) t WHERE value IS NOT NULL AND value <> '' GROUP BY 1 ORDER BY 2 DESC`
      : `SELECT lower(${c.mood}) value, count(*)::int n FROM ${c.from} WHERE ${where} AND ${labelled} GROUP BY 1 ORDER BY 2 DESC`;
    const { rows } = await withLongTimeout(REQUEST_TIMEOUT_MS, (client) => client.query<MoodCount>(sql,
      values,
    ));
    return rows;
  });
}

/** Calendar date (YYYY-MM-DD) in Jakarta, `offset` days from today. */
const jakartaDay = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

/** Items per day from `from` to `to` (inclusive): the whole bank, or one key's scope when given. */
async function countPerDay(type: MediaType, from: string, to: string, scope?: KeyScope): Promise<DailyCount[]> {
  if (!scope) {
    // Whole bank: the plain table, no analysis join, so the timestamp index does all the work.
    const [table, ts] = type === "social" ? ["post_main", "post_timestamps"] : ["news_main", "news_timestamp"];
    const { rows } = await analyticsPool().query<DailyCount>(
      `SELECT to_char(${ts}::date, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM ${table}
       WHERE ${ts} >= $1::date AND ${ts} < $2::date + 1 AND ${ts} <= now() GROUP BY 1 ORDER BY 1`, [from, to]);
    return rows;
  }
  const range = new URLSearchParams({ from, to });
  // A project's stored matches are counted per day in Signalbase: sending 14 days of PPIS codes took ~20 s.
  const stored = !sourceChecks(range, scope) && storedItems(type, range, scope);
  if (stored) return perDay(stored.at);
  const c = COLUMNS[type];
  const { where, values } = buildWhere(type, range, scope);
  const { rows } = await analyticsPool().query<DailyCount>(
    `SELECT to_char(${c.timestamp}::date, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM ${c.from} WHERE ${where} GROUP BY 1 ORDER BY 1`, values);
  return rows;
}

/** Counts per calendar day of sorted times (YYYY-MM-DDTHH:MM:SS), oldest first. */
export function perDay(times: string[]): DailyCount[] {
  const out: DailyCount[] = [];
  for (const at of times) {
    const day = at.slice(0, 10);
    if (out.at(-1)?.day === day) out[out.length - 1].n++;
    else out.push({ day, n: 1 });
  }
  return out;
}

// Finished days never change, so they are counted once per calendar day (the key includes the date);
// only today is recounted, briefly cached and refreshed in the background.
const closedDaysCache = sharedCache<DailyCount[]>("bank.closedDays", { ttlMs: 24 * 60 * 60_000, maxEntries: 200 });
const todayCache = sharedCache<DailyCount[]>("bank.today", { ttlMs: 2 * 60_000, maxEntries: 200, staleWhileRevalidate: true });

/** Items per calendar day over the last `days` days, oldest first: the whole bank, or one key's scope when given. */
export async function dailyVolume(type: MediaType, days = 14, scope?: KeyScope): Promise<DailyCount[]> {
  const today = jakartaDay();
  const scopeKey = scope ? filterKey(type, new URLSearchParams(), scope) : `${type}|bank`;
  const [closed, current] = await Promise.all([
    closedDaysCache(`${scopeKey}|${days}|${today}`, () => countPerDay(type, jakartaDay(-(days - 1)), jakartaDay(-1), scope)),
    todayCache(scopeKey, () => countPerDay(type, today, today, scope)),
  ]);
  return [...closed, ...current.filter((d) => d.day === today)];
}

/** What the public API can break matches down by. `city` exists for online news only. */
export const BREAKDOWN_FIELDS = ["day", "source", "province", "city", "mood"] as const;
export type BreakdownField = (typeof BREAKDOWN_FIELDS)[number];
export const isBreakdownField = (value: string | null): value is BreakdownField => BREAKDOWN_FIELDS.includes(value as BreakdownField);

/** One group: its value (a date, source, region code or mood; null = unknown), a readable name for regions, its item
 *  count, and its items per emotion (social) or sentiment (online), value null = not analysed yet. */
export type BreakdownRow = { value: string | null; label: string | null; n: number; moods: { value: string | null; n: number }[] };

/** The grouping expression, its name column and the join that names it. */
function breakdownSql(type: MediaType, field: BreakdownField) {
  const c = COLUMNS[type];
  switch (field) {
    case "day": return { value: `to_char(${c.timestamp}::date, 'YYYY-MM-DD')`, label: "NULL", join: "" };
    case "source": return { value: c.source, label: "NULL", join: "" };
    case "mood": return { value: `lower(${c.mood})`, label: "NULL", join: "" };
    case "province": {
      const code = type === "social" ? "a.province_id::text" : "n.region_code";
      return { value: code, label: "pr.name", join: `LEFT JOIN region_indonesia_provinces pr ON pr.province_code = ${code}` };
    }
    case "city": return { value: "n.city_code", label: "ci.name", join: "LEFT JOIN region_indonesia_cities ci ON ci.city_code = n.city_code" };
  }
}

// Same lifetime as the mood split: a long range over a broad scope takes several seconds, so it is served stale while it
// refreshes and only the first request waits.
const breakdownCache = sharedCache<BreakdownRow[]>("bank.breakdown", { ttlMs: 10 * 60_000, maxEntries: 300, staleWhileRevalidate: true });

/** Matches grouped by one field, each with its emotion or sentiment split. Days come oldest first, everything else largest first. */
export function breakdown(type: MediaType, params: URLSearchParams, scope: KeyScope, field: BreakdownField) {
  if (field === "city" && type !== "online") throw new Error("city is only recorded for online news");
  return breakdownCache(`${filterKey(type, params, scope)}|${field}`, async () => {
    const c = COLUMNS[type];
    const g = breakdownSql(type, field);
    const { where, values } = buildWhere(type, params, scope);
    const { rows } = await withLongTimeout(REQUEST_TIMEOUT_MS, (client) => client.query<{ value: string | null; label: string | null; mood: string | null; n: number }>(
      `SELECT ${g.value} AS value, max(${g.label}) AS label, nullif(lower(${c.mood}), '') AS mood, count(*)::int AS n
       FROM ${c.from} ${g.join} WHERE ${where} GROUP BY 1, 3`, values));
    const groups = new Map<string | null, BreakdownRow>();
    for (const row of rows) {
      const group = groups.get(row.value) ?? { value: row.value, label: row.label, n: 0, moods: [] };
      group.n += row.n;
      group.label ??= row.label;
      group.moods.push({ value: row.mood, n: row.n });
      groups.set(row.value, group);
    }
    const list = [...groups.values()];
    for (const group of list) group.moods.sort((a, b) => b.n - a.n);
    return field === "day"
      ? list.sort((a, b) => (a.value ?? "").localeCompare(b.value ?? ""))
      : list.sort((a, b) => b.n - a.n);
  });
}

/** Emotion or sentiment split over a known set of items (e.g. the ones the AI has labelled). */
export async function moodsForCodes(type: MediaType, codes: string[]): Promise<MoodCount[]> {
  if (!codes.length) return [];
  const c = COLUMNS[type];
  const { rows } = await bankPool().query<MoodCount>(
    `SELECT lower(${c.mood}) value, count(*)::int n FROM ${c.from} WHERE ${c.code} = ANY($1) AND ${c.mood} IS NOT NULL AND ${c.mood} <> '' GROUP BY 1 ORDER BY 2 DESC`,
    [codes],
  );
  return rows;
}
