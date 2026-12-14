import assert from "node:assert/strict";
import { test } from "node:test";
import { importPlan, keyServes } from "../src/lib/ai/keys";

test("a key only serves its own provider and address", () => {
  const deepseek = { kind: "openai_compatible", baseUrl: "https://api.deepseek.com" };
  assert.equal(keyServes(deepseek, { kind: "openai_compatible", baseUrl: "https://api.deepseek.com/" }), true);
  assert.equal(keyServes(deepseek, { kind: "openai_compatible", baseUrl: "https://api.openai.com/v1" }), false);
  assert.equal(keyServes(deepseek, { kind: "anthropic", baseUrl: "" }), false);
  assert.equal(keyServes({ kind: "anthropic", baseUrl: null }, { kind: "anthropic", baseUrl: "" }), true);
});

test("importing keys reuses listed ones and merges the same secret", () => {
  const ds = (secret: string) => ({ secret, kind: "openai_compatible", baseUrl: "https://api.deepseek.com" });
  const listed = [{ ...ds("sk-listed"), id: "k1" }];
  const found = [ds("sk-a"), ds("sk-listed"), ds("sk-a"), { ...ds("sk-a"), kind: "anthropic", baseUrl: null }];
  const plan = importPlan(found, listed);
  assert.equal(plan.create.length, 2); // sk-a for DeepSeek once, and sk-a for Claude
  assert.deepEqual(plan.targets, [{ create: 0 }, { id: "k1" }, { create: 0 }, { create: 1 }]);
});
