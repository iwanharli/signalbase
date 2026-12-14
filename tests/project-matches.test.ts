import { test } from "node:test";
import assert from "node:assert/strict";
import { codesBetween, type MatchSet } from "../src/lib/media/matchSet";
import { buildWhere } from "../src/lib/server/bank/query";
import { parseKeyScope } from "../src/lib/media/keyScope";

const set: MatchSet = {
  coverFrom: "2026-09-01",
  codes: ["a", "b", "c", "d", "e"],
  at: ["2026-09-01T00:00:00", "2026-11-20T08:00:00", "2026-11-21T23:59:59", "2026-11-22T00:00:00", "2026-11-27T10:00:00"],
};

test("codesBetween: the stored codes of a date range, both ends inclusive", () => {
  assert.deepEqual(codesBetween(set, null, null), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(codesBetween(set, "2026-11-21", null), ["c", "d", "e"]);
  assert.deepEqual(codesBetween(set, null, "2026-11-21"), ["a", "b", "c"]);
  assert.deepEqual(codesBetween(set, "2026-11-21", "2026-11-21"), ["c"]);
  assert.deepEqual(codesBetween(set, "2026-11-22T00:00:00", null), ["d", "e"]);
  assert.deepEqual(codesBetween(set, "2026-12-01", null), []);
  assert.deepEqual(codesBetween(set, "2026-11-25", "2026-11-23"), []);
});

const keywords = Array.from({ length: 70 }, (_, i) => `kata${i} polisi`);

test("parseKeyScope keeps the other restrictions of a long keyword list", () => {
  const scope = parseKeyScope({ types: ["social"], relevance: "relevant" }, keywords);
  assert.equal(scope.keywords.length, 70);
  assert.deepEqual(scope.types, ["social"]);
  assert.equal(scope.relevance, "relevant");
});

test("buildWhere: stored matches replace the keyword search within their range", () => {
  const scope = { ...parseKeyScope({}, keywords), matched: { social: set } };
  const recent = buildWhere("social", new URLSearchParams({ from: "2026-11-21" }), scope);
  assert.ok(!recent.where.includes("to_tsquery"), "no keyword search for a range the matches cover");
  assert.ok(recent.values.some((v) => Array.isArray(v) && v.join() === "c,d,e"));

  // No date range: every stored match, nothing older is searched (that search is what took minutes).
  const all = buildWhere("social", new URLSearchParams(), scope);
  assert.ok(!all.where.includes("to_tsquery"));
  assert.ok(all.values.some((v) => Array.isArray(v) && v.length === 5));

  const since = buildWhere("social", new URLSearchParams({ since: "2026-11-22 00:00:00" }), scope);
  assert.ok(!since.where.includes("to_tsquery"));
  assert.ok(since.values.some((v) => Array.isArray(v) && v.join() === "d,e"));

  // Without stored matches (still matching, or online not covered): the search as before.
  const plain = buildWhere("online", new URLSearchParams({ from: "2026-11-21" }), scope);
  assert.ok(plain.where.includes("to_tsquery"));
});

test("cursor window trims stored matches to the cursor's side", async () => {
  const { cursorWindow } = await import("../src/lib/server/bank/items");
  const scope = { ...parseKeyScope({}, ["polisi"]), matched: { social: set } };
  const codesFor = (range: URLSearchParams) => buildWhere("social", range, scope).values.find(Array.isArray);
  // Newer than a cursor on 21 Nov: that day onward only.
  assert.deepEqual(codesFor(cursorWindow("newer", "2026-11-21T10:00:00.000000")), ["c", "d", "e"]);
  // Older than a cursor on 27 Nov: the week before it (the caller widens to everything when the page is not full).
  assert.deepEqual(codesFor(cursorWindow("older", "2026-11-27T10:00:00.000000")), ["b", "c", "d", "e"]);
  assert.deepEqual(Object.fromEntries(cursorWindow("older", "2026-11-27T10:00:00.000000")), { from: "2026-11-20", to: "2026-11-27" });
});

test("mergeBetween: one timeline of stored and image matches, each code once, nothing after `until`", async () => {
  const { mergeBetween } = await import("../src/lib/media/matchSet");
  const images: MatchSet = { coverFrom: "", codes: ["x", "c", "y"], at: ["2026-11-20T09:00:00", "2026-11-21T23:59:59", "2026-11-27T11:00:00"] };
  assert.deepEqual(mergeBetween(set, images, "2026-11-20", null, "2026-11-27T10:30:00"), ["b", "x", "c", "d", "e"]);
  assert.deepEqual(mergeBetween(set, undefined, "2026-11-21", "2026-11-22", "9999"), ["c", "d"]);
  assert.deepEqual(mergeBetween(undefined, images, null, null, "9999"), ["x", "c", "y"]);
});

test("onlyCodes keeps the given codes with their times", async () => {
  const { onlyCodes } = await import("../src/lib/media/matchSet");
  assert.deepEqual(onlyCodes(set, new Set(["b", "e", "zz"])), { coverFrom: "2026-09-01", codes: ["b", "e"], at: ["2026-11-20T08:00:00", "2026-11-27T10:00:00"] });
});
