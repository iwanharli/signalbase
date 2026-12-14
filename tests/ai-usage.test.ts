import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceSpent, keyHoldReason, rowCost, topUps, totalsBy, usageCsv, type UsageRow } from "../src/lib/ai/usage";

const price = { input: 1, cached: 0.1, output: 2 };

test("a row costs its stored cost, or its tokens and searches at the model price", () => {
  assert.equal(rowCost({ model: "x", input: 0, cached: 0, output: 0, searches: 0, cost: 0.5 }, price), 0.5);
  // 1M input (of which 0 cached) at 1 + 0.5M output at 2 = 2 USD; plus 2 searches
  const cost = rowCost({ model: "x", input: 1_000_000, cached: 0, output: 500_000, searches: 2, cost: null }, price);
  assert.ok(Math.abs(cost - (2 + 2 * 0.75 / 1000)) < 1e-9);
});

test("balance rises are top-ups, drops are what the provider charged", () => {
  const points = [
    { currency: "USD", total: 10, at: "2026-12-01T00:00:00Z" },
    { currency: "USD", total: 8, at: "2026-12-02T00:00:00Z" },
    { currency: "USD", total: 28, at: "2026-12-03T00:00:00Z" },
    { currency: "USD", total: 27.5, at: "2026-12-04T00:00:00Z" },
  ];
  assert.deepEqual(topUps(points).map((t) => t.amount), [20]);
  assert.equal(balanceSpent(points), 2.5);
});

test("a key holds for its credit floor, then its daily and monthly caps", () => {
  const key = { name: "K", minBalance: 2, dailyBudget: 1, monthlyBudget: 10 };
  assert.match(keyHoldReason(key, { balance: { currency: "USD", total: 1.5 }, today: 0, month: 0 })!, /saldo/);
  assert.match(keyHoldReason(key, { balance: { currency: "USD", total: 5 }, today: 1, month: 1 })!, /harian/);
  assert.match(keyHoldReason(key, { balance: null, today: 0.2, month: 10 })!, /bulanan/);
  assert.equal(keyHoldReason(key, { balance: { currency: "USD", total: 5 }, today: 0.2, month: 3 }), null);
  assert.equal(keyHoldReason({ name: "K", minBalance: null, dailyBudget: null, monthlyBudget: null }, { balance: null, today: 99, month: 99 }), null);
});

test("usage totals and CSV", () => {
  const row = (keyName: string, cost: number): UsageRow => ({ day: "2026-12-14", keyId: null, keyName, projectId: null, projectName: "P, satu", feature: "label", model: "m", input: 1, cached: 0, output: 1, calls: 1, searches: 0, cost });
  const totals = totalsBy([row("A", 1), row("B", 3), row("A", 1)], "keyName");
  assert.deepEqual(totals.map((t) => [t.key, t.cost, t.calls]), [["B", 3, 1], ["A", 2, 2]]);
  const csv = usageCsv([row("A", 1)]).split("\n");
  assert.equal(csv.length, 2);
  assert.match(csv[1], /^2026-12-14,A,"P, satu",Label AI,m,/);
});
