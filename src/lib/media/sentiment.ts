// Three-way sentiment for the public API, from a social post's emotion or a news item's sentiment (moodPolarity's rule:
// critical moods such as "skeptis" count as neutral).
import { moodPolarity } from "./mood";

export type Sentiment = "negative" | "neutral" | "positive";

const BY_POLARITY = { neg: "negative", neu: "neutral", pos: "positive" } as const;

/** The sentiment of one emotion or sentiment value; null when the item has none yet. */
export const sentimentOf = (mood: string | null | undefined): Sentiment | null => (mood?.trim() ? BY_POLARITY[moodPolarity(mood.trim().toLowerCase())] : null);

export type SentimentSplit = Record<Sentiment | "unlabelled", number>;

/** Item counts per sentiment, from counts per emotion or sentiment value (null or empty = not analysed yet). */
export function sentimentSplit(moods: { value: string | null; n: number }[]): SentimentSplit {
  const split: SentimentSplit = { negative: 0, neutral: 0, positive: 0, unlabelled: 0 };
  for (const { value, n } of moods) split[sentimentOf(value) ?? "unlabelled"] += n;
  return split;
}
