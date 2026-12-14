// The AI key list (/ai). Rows that use a key (Classifier, LabelAi, AiSetting) keep a copy of its encrypted secret, which the
// workers read; replacing a key here rewrites every copy, so no worker needs to know about the list.
import type { AiKey } from "@prisma/client";
import { providerLabel, apiKeyProblem } from "@/lib/ai/classifier";
import { importPlan, keyServes, normalBaseUrl, type AiKeyCreate, type AiKeyList, type AiKeyUpdate, type AiKeyUse } from "@/lib/ai/keys";
import { labelAiProvider } from "@/lib/ai/labelAi";
import { prisma } from "../db";
import { decryptSecret, encryptSecret, secretHint } from "../secrets";
import { platformKeyHint } from "./platform";
import { fillUsageKeys, forgetHold, keyHold, usageRows } from "./usage";
import { balanceSpent, topUps } from "@/lib/ai/usage";

export class AiKeyError extends Error {}

/** The listed key, checked to belong to the provider it is about to be sent to. */
export async function findKey(id: string, provider?: { kind: string; baseUrl?: string | null }) {
  const key = await prisma.aiKey.findUnique({ where: { id } });
  if (!key) throw new AiKeyError("Key AI tidak ditemukan. Pilih lagi dari daftar.");
  if (provider && !keyServes(key, provider)) throw new AiKeyError(`Key "${key.name}" bukan untuk penyedia ini`);
  return key;
}

/** Signalbase's default key, when it may be sent to this provider: what a project feature without a key of its own uses. */
export async function defaultKeyFor(provider: { kind: string; baseUrl?: string | null }) {
  const key = await prisma.aiKey.findFirst({ where: { isDefault: true, owner: "signalbase" } });
  return key && keyServes(key, provider) ? key : null;
}

/**
 * Gives Signalbase's default key to every AI categorisation (and its fallback) and AI labelling that has no key: none
 * stored and none picked. Rows whose provider the default key does not serve are left alone. Returns how many got it.
 */
export async function assignDefaultKey() {
  const key = await prisma.aiKey.findFirst({ where: { isDefault: true, owner: "signalbase" } });
  if (!key) return 0;
  const [primary, fallback, labels] = await Promise.all([
    prisma.classifier.findMany({ where: { providerKeyId: null, providerKind: { not: "signalbase" }, providerKeyEnc: "" }, select: { projectId: true, providerKind: true, providerBaseUrl: true } }),
    prisma.classifier.findMany({ where: { fallbackKind: { not: null }, fallbackKeyId: null, OR: [{ fallbackKeyEnc: null }, { fallbackKeyEnc: "" }] }, select: { projectId: true, fallbackKind: true, fallbackBaseUrl: true } }),
    prisma.labelAi.findMany({ where: { aiKeyId: null, keyEnc: "" }, select: { projectId: true, provider: true } }),
  ]);
  let given = 0;
  for (const c of primary.filter((c) => keyServes(key, { kind: c.providerKind, baseUrl: c.providerBaseUrl }))) {
    await prisma.classifier.update({ where: { projectId: c.projectId }, data: { providerKeyEnc: key.keyEnc, providerKeyHint: key.keyHint, providerKeyId: key.id } });
    given++;
  }
  for (const c of fallback.filter((c) => keyServes(key, { kind: c.fallbackKind!, baseUrl: c.fallbackBaseUrl }))) {
    await prisma.classifier.update({ where: { projectId: c.projectId }, data: { fallbackKeyEnc: key.keyEnc, fallbackKeyHint: key.keyHint, fallbackKeyId: key.id } });
    given++;
  }
  for (const l of labels.filter((l) => keyServes(key, { kind: "openai_compatible", baseUrl: labelAiProvider(l.provider).baseUrl }))) {
    await prisma.labelAi.update({ where: { projectId: l.projectId }, data: { keyEnc: key.keyEnc, keyHint: key.keyHint, aiKeyId: key.id } });
    given++;
  }
  return given;
}

/** The copy a row keeps of a key, for the column names it uses. */
export const keyCopy = (key: Pick<AiKey, "keyEnc" | "keyHint">) => ({ keyEnc: key.keyEnc, keyHint: key.keyHint });

async function uses(): Promise<Map<string, AiKeyUse[]>> {
  const [classifiers, labels, setting] = await Promise.all([
    prisma.classifier.findMany({ select: { projectId: true, providerKeyId: true, fallbackKeyId: true, project: { select: { name: true } } } }),
    prisma.labelAi.findMany({ where: { aiKeyId: { not: null } }, select: { projectId: true, aiKeyId: true, project: { select: { name: true } } } }),
    prisma.aiSetting.findUnique({ where: { id: "global" }, select: { aiKeyId: true } }),
  ]);
  const map = new Map<string, AiKeyUse[]>();
  const add = (id: string | null, use: AiKeyUse) => { if (id) map.set(id, [...(map.get(id) ?? []), use]); };
  for (const c of classifiers) {
    add(c.providerKeyId, { projectId: c.projectId, projectName: c.project.name, feature: "kategorisasi" });
    add(c.fallbackKeyId, { projectId: c.projectId, projectName: c.project.name, feature: "cadangan" });
  }
  for (const l of labels) add(l.aiKeyId, { projectId: l.projectId, projectName: l.project.name, feature: "label" });
  add(setting?.aiKeyId ?? null, { projectId: null, projectName: "Platform", feature: "ringkasan" });
  return map;
}

const DAY = 86_400_000;
const jakartaDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

export async function listKeys(): Promise<AiKeyList> {
  await importLegacyKeys();
  const since30 = new Date(Date.now() - 30 * DAY), monthFrom = new Date(`${jakartaDay().slice(0, 7)}-01T00:00:00+07:00`);
  const [keys, used, platformProjects, usage, balances] = await Promise.all([
    prisma.aiKey.findMany({ orderBy: { name: "asc" } }),
    uses(),
    prisma.classifier.findMany({ where: { providerKind: "signalbase" }, select: { project: { select: { name: true } } } }),
    usageRows(since30 < monthFrom ? since30 : monthFrom),
    prisma.aiKeyBalance.findMany({ where: { at: { gte: new Date(Date.now() - 90 * DAY) } }, orderBy: { at: "asc" } }),
  ]);
  const today = jakartaDay(), month = today.slice(0, 7), day30 = jakartaDay(since30);
  const views = await Promise.all(keys.map(async (k) => {
    const rows = usage.filter((r) => r.keyId === k.id);
    const points = balances.filter((b) => b.keyId === k.id);
    const latest = points.at(-1);
    const recent = points.filter((p) => p.at >= since30 && p.currency === latest?.currency);
    const sum = (f: (day: string) => boolean) => rows.filter((r) => f(r.day)).reduce((t, r) => t + r.cost, 0);
    return {
      id: k.id, name: k.name, kind: k.kind as AiKeyList["keys"][number]["kind"], baseUrl: k.baseUrl, hint: k.keyHint,
      owner: k.owner === "signalbase" ? "signalbase" as const : "own" as const, isDefault: k.isDefault,
      minBalance: k.minBalance, dailyBudget: k.dailyBudget, monthlyBudget: k.monthlyBudget,
      updatedAt: k.updatedAt.toISOString(), updatedBy: k.updatedBy, uses: used.get(k.id) ?? [],
      balance: latest ? { currency: latest.currency, total: latest.total, at: latest.at.toISOString() } : null,
      cost: { today: sum((d) => d === today), month: sum((d) => d.startsWith(month)), last30: sum((d) => d >= day30), charged30: recent.length > 1 ? balanceSpent(recent) : null },
      hold: await keyHold(k.id),
    };
  }));
  const names = new Map(keys.map((k) => [k.id, k.name]));
  const ups = keys.flatMap((k) => topUps(balances.filter((b) => b.keyId === k.id)).map((t) => ({ ...t, keyId: k.id, keyName: names.get(k.id)! })));
  return {
    keys: views,
    platform: { hint: platformKeyHint(), projects: platformProjects.map((p) => p.project.name) },
    topUps: ups.sort((a, b) => b.at.localeCompare(a.at)),
  };
}

async function listedWithSecrets() {
  return (await prisma.aiKey.findMany()).flatMap((k) => {
    try { return [{ id: k.id, kind: k.kind, baseUrl: k.baseUrl, secret: decryptSecret(k.keyEnc), name: k.name }]; } catch { return []; }
  });
}

export async function createKey(input: AiKeyCreate, username: string) {
  const baseUrl = input.kind === "openai_compatible" ? normalBaseUrl(input.baseUrl) : null;
  const same = (await listedWithSecrets()).find((k) => k.secret === input.apiKey && keyServes(k, { kind: input.kind, baseUrl }));
  if (same) throw new AiKeyError(`Key ini sudah ada di daftar: ${same.name}`);
  const created = await prisma.$transaction(async (tx) => {
    if (input.isDefault) await tx.aiKey.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    return tx.aiKey.create({ data: {
      name: input.name, kind: input.kind, baseUrl, keyEnc: encryptSecret(input.apiKey), keyHint: secretHint(input.apiKey),
      owner: input.owner, isDefault: input.isDefault, minBalance: input.minBalance, dailyBudget: input.dailyBudget, monthlyBudget: input.monthlyBudget, updatedBy: username,
    } });
  });
  if (input.isDefault) await assignDefaultKey();
  return created;
}

/** Renames a key, changes its owner or default, or replaces its secret everywhere it is used. */
export async function updateKey(id: string, input: AiKeyUpdate, username: string) {
  const key = await findKey(id);
  const problem = input.apiKey ? apiKeyProblem(key.kind, key.baseUrl ?? "", input.apiKey) : null;
  if (problem) throw new AiKeyError(problem);
  const secret = input.apiKey ? { keyEnc: encryptSecret(input.apiKey), keyHint: secretHint(input.apiKey) } : null;
  forgetHold(id);
  const updated = await prisma.$transaction(async (tx) => {
    if (input.isDefault) await tx.aiKey.updateMany({ where: { isDefault: true, id: { not: id } }, data: { isDefault: false } });
    const row = await tx.aiKey.update({ where: { id }, data: {
      name: input.name, owner: input.owner, isDefault: input.isDefault,
      minBalance: input.minBalance, dailyBudget: input.dailyBudget, monthlyBudget: input.monthlyBudget, updatedBy: username, ...secret,
    } });
    if (secret) {
      await tx.classifier.updateMany({ where: { providerKeyId: id }, data: { providerKeyEnc: secret.keyEnc, providerKeyHint: secret.keyHint } });
      await tx.classifier.updateMany({ where: { fallbackKeyId: id }, data: { fallbackKeyEnc: secret.keyEnc, fallbackKeyHint: secret.keyHint } });
      await tx.labelAi.updateMany({ where: { aiKeyId: id }, data: secret });
      await tx.aiSetting.updateMany({ where: { aiKeyId: id }, data: { providerKeyEnc: secret.keyEnc, providerKeyHint: secret.keyHint } });
    }
    return row;
  });
  if (input.isDefault) await assignDefaultKey();
  return updated;
}

/** Removes a key nobody uses any more. */
export async function deleteKey(id: string) {
  await findKey(id);
  const used = (await uses()).get(id);
  if (used?.length) throw new AiKeyError(`Key masih dipakai ${used.length} tempat. Ganti key di sana dulu.`);
  await prisma.aiKey.delete({ where: { id } });
}

let importing: Promise<number> | null = null;

/**
 * Moves keys typed into a form (before the list existed, or through the API) into the list and links the rows to them.
 * The same secret for the same provider becomes one entry. Rows already linked are skipped, so it is safe to run on every list.
 */
export function importLegacyKeys() {
  importing ??= runImport().then(async (n) => { await fillUsageKeys(); await assignDefaultKey(); return n; }).finally(() => { importing = null; });
  return importing;
}

async function runImport() {
  const [classifiers, labels, setting] = await Promise.all([
    prisma.classifier.findMany({
      where: { OR: [{ providerKeyId: null, providerKind: { not: "signalbase" }, providerKeyEnc: { not: "" } }, { fallbackKeyId: null, fallbackKeyEnc: { not: null } }] },
      include: { project: { select: { name: true } } },
    }),
    prisma.labelAi.findMany({ where: { aiKeyId: null, keyEnc: { not: "" } }, include: { project: { select: { name: true } } } }),
    prisma.aiSetting.findFirst({ where: { id: "global", aiKeyId: null, providerKeyEnc: { not: "" } } }),
  ]);
  type Found = { kind: string; baseUrl: string | null; secret: string; hint: string; name: string; owner: string; link: (id: string) => Promise<unknown> };
  const found: Found[] = [];
  // Ringkasan AI's key is Signalbase's own; a project's key may be either, so it starts as "own" until an admin says otherwise.
  const push = (kind: string, baseUrl: string | null, enc: string, hint: string, usedBy: string, link: Found["link"]) => {
    try {
      const url = kind === "openai_compatible" ? normalBaseUrl(baseUrl) : null;
      const owner = usedBy === "Ringkasan AI" ? "signalbase" : "own";
      found.push({ kind, baseUrl: url, secret: decryptSecret(enc), hint, name: `${providerLabel(kind, url)} · ${usedBy}`, owner, link });
    } catch { /* unreadable copy: leave the row as it is */ }
  };
  for (const c of classifiers) {
    if (!c.providerKeyId && c.providerKind !== "signalbase" && c.providerKeyEnc) {
      push(c.providerKind, c.providerBaseUrl, c.providerKeyEnc, c.providerKeyHint, c.project.name,
        (id) => prisma.classifier.update({ where: { projectId: c.projectId }, data: { providerKeyId: id } }));
    }
    if (!c.fallbackKeyId && c.fallbackKind && c.fallbackKeyEnc) {
      push(c.fallbackKind, c.fallbackBaseUrl, c.fallbackKeyEnc, c.fallbackKeyHint ?? "", c.project.name,
        (id) => prisma.classifier.update({ where: { projectId: c.projectId }, data: { fallbackKeyId: id } }));
    }
  }
  for (const l of labels) {
    push("openai_compatible", labelAiProvider(l.provider).baseUrl, l.keyEnc, l.keyHint, l.project.name,
      (id) => prisma.labelAi.update({ where: { projectId: l.projectId }, data: { aiKeyId: id } }));
  }
  if (setting) {
    push(setting.providerKind, setting.providerBaseUrl, setting.providerKeyEnc, setting.providerKeyHint, "Ringkasan AI",
      (id) => prisma.aiSetting.update({ where: { id: "global" }, data: { aiKeyId: id } }));
  }
  if (!found.length) return 0;

  const plan = importPlan(found, await listedWithSecrets() as (Found & { id: string })[]);
  const created = [];
  for (const f of plan.create) {
    created.push(await prisma.aiKey.create({ data: { name: f.name, kind: f.kind, baseUrl: f.baseUrl, keyEnc: encryptSecret(f.secret), keyHint: f.hint || secretHint(f.secret), owner: f.owner, updatedBy: "impor otomatis" } }));
  }
  for (const [i, target] of plan.targets.entries()) await found[i].link("id" in target ? target.id : created[target.create].id);
  return found.length;
}
