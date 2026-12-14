// How fresh the collector's data is, per platform: when an item last came into the source database. A platform the
// collector fills all day is late after a couple of hours without anything new; one it fills in daily batches only
// after more than a day.

export type FreshnessStatus = "ok" | "late" | "stopped";

/** One platform (social) or "online" (news): the last item that came in, and how many came in over the last 24 hours. */
export type FreshnessRow = { source: string; lastAt: string | null; lastDay: number };
export type Freshness = FreshnessRow & { status: FreshnessStatus; hoursAgo: number | null };

const HOUR = 3_600_000;

/** Hours without new data after which a platform is late and then stopped. Batched platforms (once or a few times a day). */
const RULES: Record<string, { late: number; stopped: number }> = {
  facebook: { late: 26, stopped: 48 },
  tiktok: { late: 26, stopped: 48 },
};
const CONTINUOUS = { late: 2, stopped: 6 };

/** Platforms the collector fills: listed even when nothing came in for days. */
export const KNOWN_SOURCES = ["twitter", "threads", "instagram", "youtube", "facebook", "tiktok", "online"] as const;

export function freshnessOf(row: FreshnessRow, now: Date): Freshness {
  const rule = RULES[row.source] ?? CONTINUOUS;
  if (!row.lastAt) return { ...row, status: "stopped", hoursAgo: null };
  const hoursAgo = Math.max(0, (now.getTime() - new Date(row.lastAt).getTime()) / HOUR);
  const status: FreshnessStatus = hoursAgo >= rule.stopped ? "stopped" : hoursAgo >= rule.late ? "late" : "ok";
  return { ...row, status, hoursAgo };
}

/** Every known platform (those without a row as never seen in the window), then any other the database holds. */
export function freshnessList(rows: FreshnessRow[], now: Date): Freshness[] {
  const bySource = new Map(rows.map((r) => [r.source, r]));
  const others = rows.filter((r) => !(KNOWN_SOURCES as readonly string[]).includes(r.source)).map((r) => r.source).sort();
  return [...KNOWN_SOURCES, ...others].map((source) => freshnessOf(bySource.get(source) ?? { source, lastAt: null, lastDay: 0 }, now));
}
