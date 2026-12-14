import assert from "node:assert/strict";
import { test } from "node:test";
import { freshnessList, freshnessOf } from "../src/lib/media/freshness";

const now = new Date("2026-12-14T11:00:00+07:00");
const hoursBefore = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

test("a platform filled all day is late after 2 hours and stopped after 6", () => {
  assert.equal(freshnessOf({ source: "instagram", lastAt: hoursBefore(1), lastDay: 300 }, now).status, "ok");
  assert.equal(freshnessOf({ source: "instagram", lastAt: hoursBefore(3), lastDay: 300 }, now).status, "late");
  assert.equal(freshnessOf({ source: "instagram", lastAt: hoursBefore(7), lastDay: 300 }, now).status, "stopped");
});

test("a platform filled in daily batches is only late after more than a day", () => {
  assert.equal(freshnessOf({ source: "facebook", lastAt: hoursBefore(10), lastDay: 100 }, now).status, "ok");
  assert.equal(freshnessOf({ source: "facebook", lastAt: hoursBefore(30), lastDay: 0 }, now).status, "late");
  assert.equal(freshnessOf({ source: "tiktok", lastAt: hoursBefore(50), lastDay: 0 }, now).status, "stopped");
});

test("every known platform is listed, one without data as stopped, unknown ones after", () => {
  const list = freshnessList([{ source: "threads", lastAt: hoursBefore(0.1), lastDay: 5000 }, { source: "mastodon", lastAt: hoursBefore(1), lastDay: 3 }], now);
  assert.deepEqual(list.map((f) => f.source), ["twitter", "threads", "instagram", "youtube", "facebook", "tiktok", "online", "mastodon"]);
  assert.equal(list.find((f) => f.source === "twitter")?.status, "stopped");
  assert.equal(list.find((f) => f.source === "twitter")?.hoursAgo, null);
  assert.equal(list.find((f) => f.source === "threads")?.status, "ok");
});
