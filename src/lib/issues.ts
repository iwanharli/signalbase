// Shared by the Isu page and its API: periods, row types and the keyword filter on issue titles.
import { isKeywordExpression, keywordToQuery } from "@/lib/media/keywordExpr";

export const ISSUE_PERIODS = [{ days: 1, label: "1 hari" }, { days: 3, label: "3 hari" }, { days: 7, label: "7 hari" }, { days: 14, label: "14 hari" }, { days: 30, label: "1 bulan" }] as const;
export type IssueDays = (typeof ISSUE_PERIODS)[number]["days"];
export const DEFAULT_ISSUE_DAYS: IssueDays = 7;
export const ISSUES_LIMIT = 200;
export const ISSUE_NEWS_PAGE = 20;

/** The period from ?days=; null when it is not one of the allowed choices (the value goes into SQL as a number). */
export function parseIssueDays(raw: string | null): IssueDays | null {
  if (raw === null) return DEFAULT_ISSUE_DAYS;
  const found = ISSUE_PERIODS.find((p) => String(p.days) === raw);
  return found ? found.days : null;
}

export type IssueSummary = {
  id: string; title: string;
  /** A cleaner headline the pipeline generates; often missing. */
  label: string | null;
  newsCount: number; firstSeenAt: string; lastSeenAt: string; score: number;
  /** Still receiving news (status "active"). */
  active: boolean;
};

export type IssueNews = {
  code: string; source: string; url: string | null; author: string | null; title: string; preview: string | null;
  publishedAt: string; image: string | null; category: string | null; province: string | null;
};
export type IssueSource = { source: string; count: number };

/** Escapes % _ \ so a keyword is matched literally inside ILIKE, then wraps it as a "contains" pattern. */
export const likePatterns = (keywords: string[]) => keywords.map((k) => `%${k.replace(/[\\%_]/g, "\\$&")}%`);

/** Issues whose title contains any of these are skipped (horoscopes, ads, daily gold price). Plain "contains", so keep the words specific. */
export const SPAM_TERMS = ["zodiak", "zodiac", "iklan", "harga emas", "emas antam"];

/** The submenu of /isu. A topic with `terms` only keeps issues whose title contains one of them (hardcoded for now). */
export const ISSUE_TOPICS = [
  { id: "nasional", label: "Isu Media Online", terms: [] as string[] },
  { id: "polisi", label: "Isu Media Online · Polisi", terms: ["polisi", "polri", "polda"] },
] as const;
export type IssueTopic = (typeof ISSUE_TOPICS)[number]["id"];
export const DEFAULT_ISSUE_TOPIC: IssueTopic = "nasional";

/** The topic from ?topik=; null when it is not one of the allowed choices. */
export function parseIssueTopic(raw: string | null): IssueTopic | null {
  if (raw === null) return DEFAULT_ISSUE_TOPIC;
  return ISSUE_TOPICS.find((t) => t.id === raw)?.id ?? null;
}
export const topicTerms = (topic: IssueTopic): readonly string[] => ISSUE_TOPICS.find((t) => t.id === topic)!.terms;

/**
 * WHERE fragment: title mentions any project keyword (none = all) AND any topic term (none = all) AND contains no
 * SPAM_TERMS word. Params are numbered from `first`, in that order: the plain keywords as one lower-cased text[] param,
 * then the expressions as one tsquery, then the topic and spam patterns.
 * Plain keywords go through strpos over one array rather than one ILIKE each: with 346 keywords (PPIS) the ILIKE chain
 * took 11–15 s over a week of issues, strpos 3–8 s, with the same issues matched.
 * AND / OR expressions (keywordExpr.ts) are matched as everywhere else, by full-text search: as text they never occur in
 * a title, so EWS Maluku Utara (279 expressions) got no issue at all, after 60 s of strpos over 30 days (full-text: 5 s).
 * A long list (SUBSTRING_MAX) is matched wholly by full-text, as its media are: strpos of SCOPE's 304 plain keywords over
 * 30 days (186k issues) took 19 s, 61 s with its expressions, past the timeout; full-text 3.5 s, 98% the same issues.
 * Short lists keep strpos, which also finds a keyword inside a word ("polri" in "Kapolri", 10% of Polisi's issues).
 */
const SUBSTRING_MAX = 60; // = MANY_KEYWORDS (server/projectMatches.ts), not imported: this module is shared with the client
export function titleFilter(keywords: string[], first: number, topic: readonly string[] = [], column = "ni.title") {
  const long = keywords.length >= SUBSTRING_MAX;
  const plain = long ? [] : keywords.filter((k) => !isKeywordExpression(k)).map((k) => k.toLowerCase());
  const exprQuery = keywords.filter((k) => long || isKeywordExpression(k)).flatMap((k) => {
    const r = keywordToQuery(k);
    return "query" in r && r.query ? [r.query] : [];
  }).join(" | ");
  const keywordParams = [...(plain.length ? [plain] : []), ...(exprQuery ? [exprQuery] : [])];
  const params: unknown[] = [...keywordParams, ...likePatterns([...topic]), ...likePatterns(SPAM_TERMS)];
  const any = (from: number, count: number) => `(${Array.from({ length: count }, (_, i) => `${column} ILIKE $${first + from + i}`).join(" OR ")})`;
  const kw = keywordParams.length;
  const matches = [
    ...(plain.length ? [`EXISTS (SELECT 1 FROM unnest($${first}::text[]) k WHERE strpos(lower(${column}), k) > 0)`] : []),
    ...(exprQuery ? [`to_tsvector('indonesian', ${column}) @@ to_tsquery('indonesian', $${first + (plain.length ? 1 : 0)})`] : []),
  ];
  const parts = [
    // Keywords that all failed to parse leave nothing to match: no issue, as with a keyword no title contains.
    keywords.length ? (matches.length > 1 ? `(${matches.join(" OR ")})` : matches[0] ?? "FALSE") : "TRUE",
    ...(topic.length ? [any(kw, topic.length)] : []),
    ...SPAM_TERMS.map((_, i) => `${column} NOT ILIKE $${first + kw + topic.length + i}`),
  ];
  return { sql: parts.join(" AND "), params };
}
