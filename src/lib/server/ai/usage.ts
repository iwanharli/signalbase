// The AI usage record and the balance history per key (see lib/ai/usage.ts), and the guards that make a key's users wait.
import { Prisma } from "@prisma/client";
import { keyHoldReason, PURPOSE_FEATURE, rowCost, type UsageFeature, type UsageRow } from "@/lib/ai/usage";
import { prisma } from "../db";
import { providerBalance, type Balance } from "./balance";

const BANK_NAME = "Seluruh bank data";
const jakartaDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const monthStart = () => new Date(`${jakartaDay().slice(0, 7)}-01T00:00:00+07:00`);

async function fallbackPrice() {
  const s = await prisma.aiSetting.findUnique({ where: { id: "global" }, select: { priceInput: true, priceCachedInput: true, priceOutput: true } });
  return { input: s?.priceInput ?? 0.18, cached: s?.priceCachedInput ?? 0.0036, output: s?.priceOutput ?? 0.72 };
}

type Raw = { day: string; keyId: string | null; projectId: string | null; feature: string; model: string; input: number; cached: number; output: number; calls: number; searches: number; cost: number | null };

/** The record from `from` on, one row per Jakarta day, key, project, feature and model; optionally one key only. */
export async function usageRows(from: Date, keyId?: string): Promise<UsageRow[]> {
  const byKey = (column: string) => (keyId ? Prisma.sql`and ${Prisma.raw(column)} = ${keyId}` : Prisma.empty);
  const raw = await prisma.$queryRaw<Raw[]>`
    select to_char(hour + interval '7 hours', 'YYYY-MM-DD') as day, "keyId", "projectId", 'kategorisasi' as feature, model,
      sum("inputTokens")::float as input, 0::float as cached, sum("outputTokens")::float as output, sum(calls)::float as calls, 0::float as searches, null::float as cost
    from "TokenUsage" where hour >= ${from} ${byKey('"keyId"')} group by 1, 2, 3, 5
    union all
    select to_char(hour + interval '7 hours', 'YYYY-MM-DD'), "keyId", "projectId", 'label', model,
      sum("inputTokens")::float, sum("cachedTokens")::float, sum("outputTokens")::float, sum(calls)::float, sum(searches)::float, null::float
    from "LabelAiUsage" where hour >= ${from} ${byKey('"keyId"')} group by 1, 2, 3, 5
    union all
    select to_char(at + interval '7 hours', 'YYYY-MM-DD'), "keyId", scope, purpose, model,
      sum("inputTokens")::float, sum("cachedTokens")::float, sum("outputTokens")::float, count(*)::float, 0::float, sum(cost)::float
    from "AiUsageLog" where at >= ${from} ${byKey('"keyId"')} group by 1, 2, 3, 4, 5`;
  const [price, keys, projects] = await Promise.all([
    fallbackPrice(),
    prisma.aiKey.findMany({ select: { id: true, name: true } }),
    prisma.project.findMany({ where: { id: { in: [...new Set(raw.map((r) => r.projectId).filter((id): id is string => !!id && id !== "bank"))] } }, select: { id: true, name: true } }),
  ]);
  const keyName = new Map(keys.map((k) => [k.id, k.name]));
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  return raw.map((r) => ({
    day: r.day, keyId: r.keyId, keyName: r.keyId ? keyName.get(r.keyId) ?? "Key dihapus" : "Signalbase AI / tanpa key",
    projectId: r.projectId === "bank" ? null : r.projectId,
    projectName: !r.projectId || r.projectId === "bank" ? BANK_NAME : projectName.get(r.projectId) ?? "Proyek dihapus",
    feature: (PURPOSE_FEATURE[r.feature] ?? r.feature) as UsageFeature, model: r.model,
    input: r.input, cached: r.cached, output: r.output, calls: r.calls, searches: r.searches, cost: rowCost(r, price),
  })).sort((a, b) => b.day.localeCompare(a.day) || b.cost - a.cost);
}

/**
 * Tags usage written before keys were recorded (or by an older worker still running) with the key that most likely paid:
 * the project's key with the same last 4 characters (categorisation), the project's key (labelling), Ringkasan AI's key.
 */
export async function fillUsageKeys() {
  await prisma.$executeRaw`update "TokenUsage" t set "keyId" = c."providerKeyId" from "Classifier" c
    where t."keyId" is null and t."projectId" = c."projectId" and c."providerKeyId" is not null and t."keyHint" = c."providerKeyHint"`;
  await prisma.$executeRaw`update "TokenUsage" t set "keyId" = c."fallbackKeyId" from "Classifier" c
    where t."keyId" is null and t."projectId" = c."projectId" and c."fallbackKeyId" is not null and t."keyHint" = c."fallbackKeyHint"`;
  // A key replaced since: the only listed key with those last 4 characters.
  await prisma.$executeRaw`update "TokenUsage" t set "keyId" = k.id from "AiKey" k
    where t."keyId" is null and t."keyHint" = k."keyHint" and (select count(*) from "AiKey" k2 where k2."keyHint" = k."keyHint") = 1`;
  await prisma.$executeRaw`update "LabelAiUsage" u set "keyId" = l."aiKeyId" from "LabelAi" l
    where u."keyId" is null and u."projectId" = l."projectId" and l."aiKeyId" is not null`;
  await prisma.$executeRaw`update "AiUsageLog" g set "keyId" = s."aiKeyId" from "AiSetting" s
    where g."keyId" is null and s.id = 'global' and s."aiKeyId" is not null`;
}

/** Stores a key's balance; skips a write when nothing changed in the last 10 minutes. */
export async function recordKeyBalance(keyId: string, balance: Balance) {
  if (!balance.supported) return;
  for (const b of balance.balances) {
    const last = await prisma.aiKeyBalance.findFirst({ where: { keyId, currency: b.currency }, orderBy: { at: "desc" } });
    if (last && last.total === b.total && Date.now() - last.at.getTime() < 10 * 60_000) continue;
    await prisma.aiKeyBalance.create({ data: { keyId, currency: b.currency, total: b.total } });
  }
}

const isDeepSeek = (baseUrl: string | null) => /(^|\.)deepseek\.com/i.test(baseUrl ?? "");

/** Every key whose provider reports credit, at most hourly: the balance history and top-ups on /ai. */
export async function recordKeyBalances(everyMs = 60 * 60_000) {
  const keys = await prisma.aiKey.findMany({ where: { kind: "openai_compatible" } });
  for (const key of keys.filter((k) => isDeepSeek(k.baseUrl))) {
    const last = await prisma.aiKeyBalance.findFirst({ where: { keyId: key.id }, orderBy: { at: "desc" }, select: { at: true } });
    if (last && Date.now() - last.at.getTime() < everyMs) continue;
    try {
      await recordKeyBalance(key.id, await providerBalance({ kind: "openai_compatible", baseUrl: key.baseUrl, model: "", apiKeyEnc: key.keyEnc }));
    } catch (error) {
      console.warn(`[saldo] ${key.name}: ${(error as Error).message}`);
    }
  }
}

const holds = new Map<string, { at: number; reason: string | null }>();
/** Drops a key's cached guard after its limits change (this process only; the workers notice within a minute). */
export const forgetHold = (keyId: string) => holds.delete(keyId);

/** Why everything using this key must wait now (its credit floor or cost caps), or null. Cached for a minute per key. */
export async function keyHold(keyId: string | null | undefined): Promise<string | null> {
  if (!keyId) return null;
  const cached = holds.get(keyId);
  if (cached && Date.now() - cached.at < 60_000) return cached.reason;
  const key = await prisma.aiKey.findUnique({ where: { id: keyId }, select: { name: true, minBalance: true, dailyBudget: true, monthlyBudget: true } });
  let reason: string | null = null;
  if (key && (key.minBalance != null || key.dailyBudget != null || key.monthlyBudget != null)) {
    const balance = key.minBalance != null ? await prisma.aiKeyBalance.findFirst({ where: { keyId }, orderBy: { at: "desc" } }) : null;
    let today = 0, month = 0;
    if (key.dailyBudget != null || key.monthlyBudget != null) {
      const day = jakartaDay();
      for (const r of await usageRows(monthStart(), keyId)) { month += r.cost; if (r.day === day) today += r.cost; }
    }
    reason = keyHoldReason(key, { balance, today, month });
  }
  holds.set(keyId, { at: Date.now(), reason });
  return reason;
}
