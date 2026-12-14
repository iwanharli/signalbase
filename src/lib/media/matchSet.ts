// A project's stored keyword matches (server/projectMatches.ts), as its source-database queries use them.
import type { MediaType } from "./types";

/** A project's stored matches of one media type: codes sorted by time, and the time each was posted (naive
 *  "YYYY-MM-DDTHH:MM:SS", as the source stores it). Every item at or after `coverFrom` (YYYY-MM-DD) is in it. */
export type MatchSet = { coverFrom: string; codes: string[]; at: string[] };
export type MatchSets = Partial<Record<MediaType, MatchSet>>;

/** Index range [start, end) of a match set's items posted in [from, to] (YYYY-MM-DD, or from with a time; either open);
 *  `at` is sorted, so two binary searches. */
function rangeOf(set: MatchSet, from: string | null, to: string | null) {
  const first = (pred: (at: string) => boolean) => {
    let lo = 0, hi = set.at.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pred(set.at[mid])) hi = mid; else lo = mid + 1; }
    return lo;
  };
  const start = from ? first((at) => at >= from) : 0;
  const end = to ? first((at) => at.slice(0, 10) > to) : set.at.length;
  return [start, Math.max(start, end)] as const;
}

/** Codes of a match set posted in [from, to] (YYYY-MM-DD, either open). */
export function codesBetween(set: MatchSet, from: string | null, to: string | null) {
  const [start, end] = rangeOf(set, from, to);
  return set.codes.slice(start, end);
}

/** Codes of two sets (stored keyword matches, image-text matches) posted in [from, to] and not after `until` (naive
 *  "YYYY-MM-DDTHH:MM:SS"), as one timeline, oldest first, each code once. Both sets are sorted, so one merge pass. */
export function mergeBetween(a: MatchSet | undefined, b: MatchSet | undefined, from: string | null, to: string | null, until: string) {
  const empty: MatchSet = { coverFrom: "", codes: [], at: [] };
  const [x, y] = [a ?? empty, b ?? empty];
  const [xStart, iEnd] = rangeOf(x, from, to);
  const [yStart, jEnd] = rangeOf(y, from, to);
  let i = xStart, j = yStart;
  const out: { codes: string[]; at: string[] } = { codes: [], at: [] };
  const seen = new Set<string>();
  while (i < iEnd || j < jEnd) {
    const takeX = j >= jEnd || (i < iEnd && x.at[i] <= y.at[j]);
    const [code, at] = takeX ? [x.codes[i++], x.at[i - 1]] : [y.codes[j++], y.at[j - 1]];
    if (at > until) break; // both are sorted: everything after is later still
    if (!seen.has(code)) { seen.add(code); out.codes.push(code); out.at.push(at); }
  }
  return out;
}

/** The set limited to the given codes (for queries that already know which items they check). */
export function onlyCodes(set: MatchSet, codes: Set<string>): MatchSet {
  const keep = set.codes.flatMap((code, i) => (codes.has(code) ? [i] : []));
  return { coverFrom: set.coverFrom, codes: keep.map((i) => set.codes[i]), at: keep.map((i) => set.at[i]) };
}
