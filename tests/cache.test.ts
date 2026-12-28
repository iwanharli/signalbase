import { test } from "node:test";
import assert from "node:assert/strict";
import { awaitingRefresh, createCache } from "../src/lib/server/bank/cache";

const tick = () => new Promise((r) => setTimeout(r, 5));

test("cache: stale value served at once to visitors, refresh in the background", async () => {
  const cache = createCache<number>({ ttlMs: 1, staleWhileRevalidate: true });
  let n = 0, release!: () => void;
  const load = () => (++n === 1 ? Promise.resolve(n) : new Promise<number>((r) => { release = () => r(n); }));
  assert.equal(await cache("k", load), 1);
  await tick();
  assert.equal(await cache("k", load), 1); // stale, refresh started
  assert.equal(n, 2);
  assert.equal(await cache("k", load), 1); // still one refresh
  assert.equal(n, 2);
  release(); await tick();
  assert.equal(await cache("k", load), 2);
});

test("cache: awaitingRefresh waits for the refresh (one at a time for the warmer)", async () => {
  const cache = createCache<number>({ ttlMs: 1, staleWhileRevalidate: true });
  let n = 0, running = 0, most = 0;
  const load = async () => { running++; most = Math.max(most, running); await tick(); running--; return ++n; };
  await cache("a", load); await cache("b", load);
  await tick();
  // A warmer reading two stale entries in turn: each refresh finishes before the next starts, and it gets the new value.
  most = 0;
  const got = await awaitingRefresh(async () => [await cache("a", load), await cache("b", load)]);
  assert.deepEqual(got, [3, 4]);
  assert.equal(most, 1);
  // A visitor reading a stale entry while the warmer refreshes it shares that refresh instead of starting another.
  await tick();
  const warmer = awaitingRefresh(() => cache("a", load));
  assert.equal(await cache("a", load), 3);
  assert.equal(await warmer, 5);
  assert.equal(n, 5);
});

test("cache: a failed refresh under awaitingRefresh rejects, and the old value is kept", async () => {
  const cache = createCache<number>({ ttlMs: 1, staleWhileRevalidate: true });
  await cache("k", async () => 1);
  await tick();
  await assert.rejects(awaitingRefresh(() => cache("k", async () => { throw new Error("sumber sibuk"); })));
  assert.equal(await cache("k", async () => 2), 1); // old value served; a new refresh started
  await tick();
  assert.equal(await cache("k", async () => 3), 2);
});
