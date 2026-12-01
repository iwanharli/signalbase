import assert from "node:assert/strict";
import { test } from "node:test";
import { sentimentOf, sentimentSplit } from "../src/lib/media/sentiment";
import { isBreakdownField } from "../src/lib/server/bank/stats";

test("an emotion (social) or a sentiment (online) becomes negative, neutral or positive", () => {
  assert.equal(sentimentOf("marah"), "negative");
  assert.equal(sentimentOf("menolak"), "negative");
  assert.equal(sentimentOf("kecewa"), "negative");
  assert.equal(sentimentOf("mendukung"), "positive");
  assert.equal(sentimentOf("puas"), "positive");
  assert.equal(sentimentOf("netral"), "neutral");
  assert.equal(sentimentOf("skeptis"), "neutral"); // critical moods count as neutral
  assert.equal(sentimentOf("negative"), "negative");
  assert.equal(sentimentOf(" Positive "), "positive");
  assert.equal(sentimentOf("neutral"), "neutral");
});

test("an item without an emotion or sentiment has none", () => {
  assert.equal(sentimentOf(null), null);
  assert.equal(sentimentOf(undefined), null);
  assert.equal(sentimentOf("  "), null);
});

test("counts per emotion add up per sentiment, unanalysed items apart", () => {
  assert.deepEqual(
    sentimentSplit([{ value: "marah", n: 5 }, { value: "menolak", n: 2 }, { value: "mendukung", n: 3 }, { value: "netral", n: 4 }, { value: null, n: 6 }, { value: "", n: 1 }]),
    { negative: 7, neutral: 4, positive: 3, unlabelled: 7 },
  );
  assert.deepEqual(sentimentSplit([]), { negative: 0, neutral: 0, positive: 0, unlabelled: 0 });
});

test("breakdowns accept only the listed fields", () => {
  for (const field of ["day", "source", "province", "city", "mood"]) assert.ok(isBreakdownField(field));
  for (const field of [null, "", "Day", "keyword", "day;--"]) assert.ok(!isBreakdownField(field));
});
