// Stored AI labelling settings of a project, including its own provider key.
import type { LabelAi } from "@prisma/client";
import { labelAiProvider, type LabelAiInput, type LabelAiProviderId, type LabelAiSaved } from "@/lib/ai/labelAi";
import { keyAccess, type PanelUser } from "../auth";
import { prisma } from "../db";
import { encryptSecret, secretHint } from "../secrets";
import type { ProviderConfig } from "./providers";
import { aiPlanProblem } from "./providerPolicy";
import { AiKeyError, defaultKeyFor, findKey } from "./keys";

export class LabelAiError extends Error {}

/** Why this account may not manage a project's AI labelling, or null. Only its owner and admins may. */
export async function labelAiBlocked(user: PanelUser, projectId: string) {
  return user.role !== "viewer" && (await keyAccess(user, projectId)) === "full" ? null : "Hanya pemilik proyek atau admin yang dapat mengatur AI label.";
}

/** AI labelling always uses the project's own key, so only plans that allow one may use it. */
export async function labelAiPlanProblem(user: PanelUser, model: string) {
  const problem = await aiPlanProblem(user, { provider: { kind: "openai_compatible", model }, fallback: null });
  return problem ? "Pelabelan AI dengan API key sendiri butuh paket Pro atau Instansi." : null;
}

export const publicLabelAi = (row: LabelAi): LabelAiSaved => ({
  provider: row.provider as LabelAiProviderId, model: row.model, apiKeyHint: row.keyHint, keyId: row.aiKeyId, prompt: row.prompt,
  startFrom: row.startFrom?.toISOString() ?? null, enabled: row.enabled,
  updatedBy: row.updatedBy, updatedAt: row.savedAt.toISOString(),
});

/** The stored key, only for the provider it was entered for: it must never be sent to another one. */
export function storedKeyFor(row: Pick<LabelAi, "provider" | "keyEnc"> | null, provider: string) {
  if (row?.provider === provider) return row.keyEnc;
  throw new LabelAiError(row ? "Ganti penyedia: isi API key penyedia yang baru" : "Isi API key penyedia AI dulu");
}

/** The encrypted key a test or save uses: the listed one, the typed one, or the stored one of the same provider. */
export async function labelAiKey(input: { provider: string; apiKey: string; keyId: string | null }, row: Pick<LabelAi, "provider" | "keyEnc"> | null) {
  if (input.keyId) {
    try {
      const key = await findKey(input.keyId, { kind: "openai_compatible", baseUrl: labelAiProvider(input.provider).baseUrl });
      return { keyEnc: key.keyEnc, keyHint: key.keyHint, aiKeyId: key.id };
    } catch (e) {
      throw e instanceof AiKeyError ? new LabelAiError(e.message) : e;
    }
  }
  if (input.apiKey) return { keyEnc: encryptSecret(input.apiKey), keyHint: secretHint(input.apiKey), aiKeyId: null };
  return { keyEnc: storedKeyFor(row, input.provider), keyHint: null, aiKeyId: undefined };
}

export function labelAiConfig(provider: string, model: string, apiKeyEnc: string): ProviderConfig {
  return { kind: "openai_compatible", baseUrl: labelAiProvider(provider).baseUrl, model, apiKeyEnc };
}

export async function saveLabelAi(projectId: string, input: LabelAiInput, username: string) {
  const data = {
    provider: input.provider, model: input.model, prompt: input.prompt, startFrom: input.startFrom ? new Date(input.startFrom) : null,
    enabled: input.enabled, updatedBy: username, savedAt: new Date(),
    // A save is a person acting on whatever stopped the worker: try again right away.
    lastError: null, errorStreak: 0, retryAfter: null,
  };
  if (input.apiKey || input.keyId) {
    const { keyEnc, keyHint, aiKeyId } = await labelAiKey(input, null);
    const key = { keyEnc, keyHint: keyHint!, aiKeyId };
    return prisma.labelAi.upsert({ where: { projectId }, create: { projectId, ...data, ...key }, update: { ...data, ...key } });
  }
  const row = await prisma.labelAi.findUnique({ where: { projectId } });
  if (!row?.keyEnc || row.provider !== input.provider) {
    // No key picked, typed or stored for this provider: Signalbase's default key, when it serves it.
    const key = await defaultKeyFor({ kind: "openai_compatible", baseUrl: labelAiProvider(input.provider).baseUrl });
    if (key) {
      const copy = { keyEnc: key.keyEnc, keyHint: key.keyHint, aiKeyId: key.id };
      return prisma.labelAi.upsert({ where: { projectId }, create: { projectId, ...data, ...copy }, update: { ...data, ...copy } });
    }
  }
  storedKeyFor(row, input.provider);
  // The provider is part of the condition: a save made meanwhile must not pair its key with this provider.
  const { count } = await prisma.labelAi.updateMany({ where: { projectId, provider: input.provider }, data });
  if (!count) throw new LabelAiError("Pengaturan baru saja diubah. Muat ulang halaman, lalu simpan lagi.");
  return prisma.labelAi.findUniqueOrThrow({ where: { projectId } });
}
