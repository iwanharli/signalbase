// Admin-side helpers for a key's AI categorisation: shaping rows for the panel and saving input.
import type { Classifier } from "@prisma/client";
import { NextResponse } from "next/server";
import type { ZodError } from "zod";
import type { ClassifierInput, ProviderKind } from "@/lib/ai/classifier";
import { prisma } from "../db";
import { encryptSecret, secretHint } from "../secrets";
import type { ProviderConfig } from "./providers";
import { platformProvider } from "./platform";
import { defaultKeyFor, findKey } from "./keys";
import { Prisma } from "@prisma/client";
import { MEDIA_TYPES } from "@/lib/media/types";
import { categoriesForType } from "@/lib/ai/classifier";

/** A classifier as the panel sees it: the provider key itself is never returned, only its last four characters. */
export const publicClassifier = (c: Classifier) => ({
  projectId: c.projectId,
  provider: { kind: c.providerKind, baseUrl: c.providerBaseUrl, model: c.providerModel, apiKeyHint: c.providerKeyHint, keyId: c.providerKeyId },
  fallback: c.fallbackKind ? { kind: c.fallbackKind, baseUrl: c.fallbackBaseUrl, model: c.fallbackModel, apiKeyHint: c.fallbackKeyHint, keyId: c.fallbackKeyId } : null,
  enabled: c.enabled, prompt: c.prompt, categories: c.categories, onlineCategories: c.onlineCategories, labelledOnly: c.labelledOnly, minBalance: c.minBalance, dailyBudget: c.dailyBudget, startFrom: c.startFrom,
  cursors: c.cursors, processed: c.processed, failed: c.failed, todayCount: c.todayCount, todayDate: c.todayDate,
  lastError: c.lastError, lastRunAt: c.lastRunAt, updatedAt: c.updatedAt,
});

/** The provider to call. Signalbase AI resolves to the platform's configured provider (an empty key when unset,
 *  so the call fails with a clear error instead of crashing the worker). */
export const providerConfig = (c: Pick<Classifier, "providerKind" | "providerBaseUrl" | "providerModel" | "providerKeyEnc">): ProviderConfig =>
  c.providerKind === "signalbase"
    ? platformProvider(c.providerModel) ?? { kind: "anthropic", baseUrl: null, model: "unconfigured", apiKeyEnc: "" }
    : { kind: c.providerKind as ProviderKind, baseUrl: c.providerBaseUrl, model: c.providerModel, apiKeyEnc: c.providerKeyEnc };

export class MissingProviderKeyError extends Error {
  constructor(message = "API key penyedia AI wajib diisi") { super(message); }
}

/** The fallback provider as a config, or null when none is set. */
export const fallbackConfig = (c: Pick<Classifier, "fallbackKind" | "fallbackBaseUrl" | "fallbackModel" | "fallbackKeyEnc">): ProviderConfig | null =>
  c.fallbackKind && c.fallbackModel && c.fallbackKeyEnc
    ? { kind: c.fallbackKind as ProviderKind, baseUrl: c.fallbackBaseUrl, model: c.fallbackModel, apiKeyEnc: c.fallbackKeyEnc }
    : null;

/** The key columns for a provider input: a listed key (linked), a typed one (unlinked until the list imports it), or
 *  nothing (the stored key stays). */
async function keyFields(p: ClassifierInput["provider"]) {
  if (p.keyId) {
    const key = await findKey(p.keyId, p);
    return { id: key.id, enc: key.keyEnc, hint: key.keyHint };
  }
  return p.apiKey ? { id: null, enc: encryptSecret(p.apiKey), hint: secretHint(p.apiKey) } : null;
}

/** Signalbase's default key for a provider that would otherwise have no key at all. */
async function defaultFields(p: ClassifierInput["provider"]) {
  const key = await defaultKeyFor(p);
  return key && { id: key.id, enc: key.keyEnc, hint: key.keyHint };
}

/**
 * Creates or updates a key's classifier. A new provider key replaces the stored one; an empty one keeps it.
 * Changing the prompt, categories, provider, or model restarts labelling from scratch.
 */
export async function saveClassifier(projectId: string, input: ClassifierInput) {
  const existing = await prisma.classifier.findUnique({ where: { projectId } });
  const platform = input.provider.kind === "signalbase";
  // No key picked, typed or stored: Signalbase's default key (when it serves this provider).
  const primaryKey = platform ? null : (await keyFields(input.provider))
    ?? (!existing || existing.providerKind === "signalbase" || !existing.providerKeyEnc ? await defaultFields(input.provider) : null);
  if (!existing && !primaryKey && !platform) throw new MissingProviderKeyError();

  const provider = {
    providerKind: input.provider.kind,
    providerBaseUrl: input.provider.kind === "openai_compatible" ? input.provider.baseUrl || null : null,
    providerModel: input.provider.model,
    ...(platform
      // Signalbase AI keeps no user key; the platform's key lives in the server environment.
      ? { providerKeyEnc: "", providerKeyHint: "", providerKeyId: null }
      : primaryKey ? { providerKeyEnc: primaryKey.enc, providerKeyHint: primaryKey.hint, providerKeyId: primaryKey.id } : {}),
  };
  if (!platform && existing?.providerKind === "signalbase" && !primaryKey) throw new MissingProviderKeyError();
  const fb = input.fallback;
  const fallbackKey = fb ? (await keyFields(fb)) ?? (existing?.fallbackKeyEnc ? null : await defaultFields(fb)) : null;
  if (fb && !fallbackKey && !existing?.fallbackKeyEnc) throw new MissingProviderKeyError("API key penyedia cadangan wajib diisi");
  const fallback = fb
    ? {
        fallbackKind: fb.kind, fallbackBaseUrl: fb.kind === "openai_compatible" ? fb.baseUrl || null : null, fallbackModel: fb.model,
        ...(fallbackKey ? { fallbackKeyEnc: fallbackKey.enc, fallbackKeyHint: fallbackKey.hint, fallbackKeyId: fallbackKey.id } : {}),
      }
    : { fallbackKind: null, fallbackBaseUrl: null, fallbackModel: null, fallbackKeyEnc: null, fallbackKeyHint: null, fallbackKeyId: null };
  const startFrom = input.startFrom ? new Date(input.startFrom) : null;
  const data = { ...provider, ...fallback, enabled: input.enabled, prompt: input.prompt, categories: input.categories, onlineCategories: input.onlineCategories ?? Prisma.DbNull, labelledOnly: input.labelledOnly,
    // Signalbase AI is paid by the platform, so the user's balance/budget guards do not apply.
    minBalance: platform ? null : input.minBalance, dailyBudget: platform ? null : input.dailyBudget, startFrom };

  if (!existing) {
    return prisma.classifier.create({ data: { projectId, ...data, providerKeyEnc: provider.providerKeyEnc!, providerKeyHint: provider.providerKeyHint! } });
  }
  // Prompt or provider changes invalidate every result; a category list only invalidates its own media type.
  const sharedChanged = existing.prompt !== input.prompt
    || existing.providerKind !== provider.providerKind
    || existing.providerModel !== provider.providerModel
    || (existing.providerBaseUrl ?? null) !== provider.providerBaseUrl;
  const restart = MEDIA_TYPES.filter((type) => sharedChanged
    || JSON.stringify(categoriesForType(existing, type)) !== JSON.stringify(categoriesForType({ categories: input.categories, onlineCategories: input.onlineCategories }, type)));
  // An earlier start date (or "everything") reopens the backfill; existing results are kept either way.
  const reachesFurther = !!existing.startFrom && (!startFrom || startFrom < existing.startFrom);
  const old = (existing.cursors ?? {}) as Record<string, Record<string, unknown>>;
  const cursors = Object.fromEntries(MEDIA_TYPES.flatMap((type) => {
    if (restart.includes(type) || !old[type]) return [];
    return [[type, reachesFurther ? { ...old[type], backfillDone: false } : old[type]]];
  }));
  const everything = restart.length === MEDIA_TYPES.length;
  return prisma.$transaction(async (tx) => {
    let removed = 0;
    for (const type of restart) {
      // Manual corrections survive a restart while their category still exists in the new list.
      const codes = [...(categoriesForType({ categories: input.categories, onlineCategories: input.onlineCategories }, type) as { code: string }[]).map((c) => c.code), "none"];
      removed += (await tx.classification.deleteMany({ where: { projectId, type, OR: [{ manual: false }, { category: { notIn: codes } }] } })).count;
    }
    return tx.classifier.update({
      where: { projectId },
      data: {
        ...data, cursors: cursors as Prisma.InputJsonValue,
        // Turning it back on clears an automatic pause message.
        ...(input.enabled && !existing.enabled ? { lastError: null } : {}),
        ...(everything ? { processed: 0, failed: 0, lastError: null } : restart.length ? { processed: Math.max(0, existing.processed - removed), lastError: null } : {}),
      },
    });
  });
}

export function validationError(error: ZodError, fallback: string) {
  const issue = error.issues[0];
  return NextResponse.json({ error: issue?.message && !issue.message.startsWith("Invalid") ? issue.message : fallback }, { status: 400 });
}
