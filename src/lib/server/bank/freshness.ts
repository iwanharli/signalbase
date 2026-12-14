// When the collector last put data into the source database, per social platform and for online news.
import type { FreshnessRow } from "@/lib/media/freshness";
import { sharedCache } from "./cache";
import { withLongTimeout } from "./pool";

const cache = sharedCache<FreshnessRow[]>("bank.freshness", { ttlMs: 5 * 60_000, maxEntries: 1, staleWhileRevalidate: true });

// Only items published in the last 4 days are looked at (the indexed time column), so the scan stays small; a platform
// with nothing newer has no row and shows as stopped.
const SQL = `
  SELECT post_source AS source, max(created_at) AS last_at,
         count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS last_day
  FROM post_main WHERE post_timestamps > now() - interval '4 days' AND post_source IS NOT NULL GROUP BY 1
  UNION ALL
  SELECT 'online', max(created_at), count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int
  FROM news_main WHERE news_timestamp > now() - interval '4 days'`;

/** Kept 5 minutes and refreshed in the background. */
export function dataFreshness(): Promise<FreshnessRow[]> {
  return cache("all", () => withLongTimeout(60_000, async (client) => {
    const { rows } = await client.query<{ source: string; last_at: Date | null; last_day: number }>(SQL);
    return rows.map((r) => ({ source: r.source, lastAt: r.last_at?.toISOString() ?? null, lastDay: r.last_day }));
  }));
}
