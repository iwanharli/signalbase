// The AI key list on /ai (shared by panel and server): every provider key Signalbase holds. Categorisation, AI labelling
// and Ringkasan AI pick one from it instead of each form keeping its own typed-in key.
import { z } from "zod";
import { apiKeyProblem, XAI_BASE_URL } from "./classifier";

export const AI_KEY_PROVIDERS = [
  { id: "deepseek", label: "DeepSeek", kind: "openai_compatible", baseUrl: "https://api.deepseek.com" },
  { id: "claude", label: "Claude (Anthropic)", kind: "anthropic", baseUrl: "" },
  { id: "openai", label: "OpenAI", kind: "openai_compatible", baseUrl: "https://api.openai.com/v1" },
  { id: "grok", label: "Grok (xAI)", kind: "openai_compatible", baseUrl: XAI_BASE_URL },
  { id: "custom", label: "Lainnya (kompatibel OpenAI)", kind: "openai_compatible", baseUrl: "" },
] as const;

export type AiKeyKind = "anthropic" | "openai_compatible";
export const normalBaseUrl = (url: string | null | undefined) => (url ?? "").trim().replace(/\/+$/, "");

/** Whether a key may be sent to a provider: same kind and, for OpenAI-compatible ones, the same address. */
export const keyServes = (key: { kind: string; baseUrl: string | null }, provider: { kind: string; baseUrl?: string | null }) =>
  key.kind === provider.kind && (key.kind === "anthropic" || normalBaseUrl(key.baseUrl) === normalBaseUrl(provider.baseUrl));

/** Where a key is used. `feature`: kategorisasi, cadangan (the categorisation fallback), label, ringkasan. */
export type AiKeyUse = { projectId: string | null; projectName: string; feature: "kategorisasi" | "cadangan" | "label" | "ringkasan" };
export const FEATURE_LABEL: Record<AiKeyUse["feature"], string> = { kategorisasi: "Kategorisasi AI", cadangan: "Kategorisasi AI (cadangan)", label: "Label AI", ringkasan: "Ringkasan AI" };

/** Who pays for a key: Signalbase, or the institution that uses it ("own"). */
export type AiKeyOwner = "signalbase" | "own";
export const OWNER_LABEL: Record<AiKeyOwner, string> = { signalbase: "Key Signalbase", own: "Key sendiri" };
/** A key as the panel sees it: never the key itself. */
export type AiKeyLimits = { minBalance: number | null; dailyBudget: number | null; monthlyBudget: number | null };
export type AiKeyView = AiKeyLimits & {
  id: string; name: string; kind: AiKeyKind; baseUrl: string | null; hint: string; owner: AiKeyOwner; isDefault: boolean; updatedAt: string; updatedBy: string | null; uses: AiKeyUse[];
  /** Latest recorded credit (DeepSeek only). */
  balance: { currency: string; total: number; at: string } | null;
  /** Estimated cost (USD) from the usage record: today, this month, last 30 days; and what the provider took off the balance in 30 days. */
  cost: { today: number; month: number; last30: number; charged30: number | null };
  /** Why its users wait now (credit floor or a cost cap), or null. */
  hold: string | null;
};
export type AiKeyTopUp = { keyId: string; keyName: string; at: string; currency: string; amount: number; total: number };
export type AiKeyList = { keys: AiKeyView[]; platform: { hint: string | null; projects: string[] }; topUps: AiKeyTopUp[] };

const name = z.string().trim().min(2, "Nama minimal 2 karakter").max(80, "Nama maksimal 80 karakter");
const limit = z.coerce.number().min(0, "Batas tidak boleh negatif").max(1_000_000).nullable().default(null);
const limits = { minBalance: limit, dailyBudget: limit, monthlyBudget: limit };

export const aiKeyCreateSchema = z.object({
  name,
  kind: z.enum(["anthropic", "openai_compatible"]),
  baseUrl: z.string().trim().url("Base URL tidak valid").max(300).or(z.literal("")).default(""),
  apiKey: z.string().trim().min(1, "API key wajib diisi").max(400),
  owner: z.enum(["signalbase", "own"]).default("own"),
  isDefault: z.boolean().default(false),
  ...limits,
}).refine((k) => k.kind !== "openai_compatible" || !!k.baseUrl, { message: "Base URL wajib diisi", path: ["baseUrl"] })
  .refine((k) => !apiKeyProblem(k.kind, k.baseUrl, k.apiKey), { message: "API key tidak terlihat seperti API key", path: ["apiKey"] })
  .refine((k) => !k.isDefault || k.owner === "signalbase", { message: "Hanya key Signalbase yang bisa jadi bawaan", path: ["isDefault"] });
export type AiKeyCreate = z.infer<typeof aiKeyCreateSchema>;

/** Renaming, replacing the secret (empty keeps it), owner and default. Provider and address are fixed: projects rely on them. */
export const aiKeyUpdateSchema = z.object({
  name, apiKey: z.string().trim().max(400).default(""), owner: z.enum(["signalbase", "own"]), isDefault: z.boolean(), ...limits,
}).refine((k) => !k.isDefault || k.owner === "signalbase", { message: "Hanya key Signalbase yang bisa jadi bawaan", path: ["isDefault"] });
export type AiKeyUpdate = z.infer<typeof aiKeyUpdateSchema>;

/**
 * Which list entry each found key goes to, and which entries to create: a secret already listed for the same provider
 * reuses that entry, and the same secret found twice becomes one new entry. Used to move keys typed into forms into the list.
 */
export function importPlan<T extends { secret: string; kind: string; baseUrl: string | null }>(found: T[], listed: (T & { id: string })[]) {
  const create: T[] = [];
  const targets = found.map((f): { id: string } | { create: number } => {
    const same = (k: T) => k.secret === f.secret && keyServes(k, f);
    const old = listed.find(same);
    if (old) return { id: old.id };
    const i = create.findIndex(same);
    return { create: i >= 0 ? i : create.push(f) - 1 };
  });
  return { create, targets };
}

/** The key a form starts with when none is saved yet: Signalbase's default, when it fits the provider. */
export const defaultKey = (keys: AiKeyView[], accepts: (k: AiKeyView) => boolean) => keys.find((k) => k.isDefault && accepts(k)) ?? null;
