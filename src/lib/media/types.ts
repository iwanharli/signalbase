// Shared media types, safe to import from both server and client code.

// URL segment and API value for each media kind.
export const MEDIA_TYPES = ["social", "online"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];
export const isMediaType = (value: string): value is MediaType => (MEDIA_TYPES as readonly string[]).includes(value);

// Earlier releases used the Indonesian "sosial"; the public API still accepts it.
const LEGACY_TYPES: Record<string, MediaType> = { sosial: "social" };
export const resolveMediaType = (value: string): MediaType | null => (isMediaType(value) ? value : LEGACY_TYPES[value] ?? null);

export type Relevance = "include" | "watchlist" | "exclude";

export type Metrics = { likes: number | null; comments: number | null; shares: number | null; views: number | null };

// AI analysis details. Social posts carry most fields; news articles only have topics.
export type Analysis = {
  summary: string | null;
  target: string | null;
  score: number | null;
  signals: string[];
  topics: string[];
  factors: Record<string, number> | null;
  relevance: Relevance | null;
};

/** Who posted a social item. Social: the account; news: the writer or publisher. */
export type Author = {
  name: string | null;
  username: string | null;
  profileUrl: string | null;
  accountType: string | null;
  followers: number | null;
  following: number | null;
};

// One post or article as the panel and the public API return it. 
export type MediaItem = {
  code: string;
  source: string;
  title: string | null;
  content: string | null;
  url: string | null;
  image: string | null;
  postType: string | null;
  category: string | null;
  province: string | null;
  location: string | null;
  publishedAt: string;
  mood: string | null;
  moodLevel: number | null;
  metrics: Metrics;
  analysis: Analysis | null;
  /** "id", "non_id" or another source language code. */
  language?: string | null;
  /** City or regency named by the news source; news only. */
  city?: string | null;
  /** Full article text when the source has it; news only (content is the preview). */
  body?: string | null;
  /** Public API: which of the key's keywords this item mentions. */
  matchedKeywords?: string[];
  /** Public API: the key's keywords named only in the item's images' text or video's speech (not in its text). */
  imageKeywords?: string[];
  /** Who posted it, when the source records it. */
  author?: Author | null;
  /** AI category, present only when browsing through an API key that uses AI categorisation. */
  classification?: ItemClassification | null;
  /** Panel: labels within the project being viewed (/projects/<id>), in the project's order; absent without a project. Not AI
   *  categorisation. */
  manualLabels?: string[];
  /** Panel: the label AI checked this item and no label fits (LabelAiItem "empty"); shown as a ✓ on the card. */
  aiChecked?: boolean;
  /** Why the label AI passed the item over without reading it (a rule, lib/ai/labelSkip); absent when it read it. */
  aiCheckedNote?: string;
  /** Panel: AI's confidence (0-100), reason and source links for the labels it gave, by label. */
  aiLabels?: Record<string, { score: number | null; reason: string | null; needsReview?: boolean; sources?: { url: string; title: string }[] }>;
  /** Shown through a project whose keywords appear only in the item's image text (media worker), not in its text. */
  matchedByImage?: boolean;
  /** Extra metadata returned only by the admin social feed. */
  socialMetadata?: { sourceUrl?: string | null; language: string | null; matchedKeywords: string[]; keywordRestricted: boolean };
};

export type ItemClassification = { category: string; label: string; confidence: number | null; reason: string | null; manual?: boolean; correctedBy?: string | null; categorizedAt?: string };


export type MoodCount = { value: string; n: number };
export type DailyCount = { day: string; n: number };

export type FilterOptions = {
  sources: string[];
  moods: string[];
  categories: string[];
  provinces: { value: string; label: string }[];
  postTypes: string[];
};
