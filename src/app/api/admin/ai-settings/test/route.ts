import { NextResponse } from "next/server";
import { aiSettingInputSchema } from "@/lib/ai/summary";
import { validationError } from "@/lib/server/ai/admin";
import { providerErrorMessage } from "@/lib/server/ai/providers";
import { getSetting, settingKey, testSetting } from "@/lib/server/ai/summary";
import { AiKeyError } from "@/lib/server/ai/keys";
import { adminRoute } from "@/lib/server/auth";

// Tests the provider in the form (unsaved values; an empty API key uses the stored one). The call is logged with its cost.
export const POST = adminRoute(async (req: Request) => {
  const parsed = aiSettingInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error, "Pengaturan AI tidak valid");
  const stored = await getSetting();
  const p = parsed.data.provider;
  let keyEnc: string | undefined;
  try {
    keyEnc = (await settingKey(p))?.providerKeyEnc ?? stored?.providerKeyEnc;
  } catch (e) {
    if (e instanceof AiKeyError) return NextResponse.json({ ok: false, error: e.message });
    throw e;
  }
  if (!keyEnc) return NextResponse.json({ ok: false, error: "Isi API key penyedia AI dulu" });
  const { provider: _provider, ...rest } = parsed.data; // eslint-disable-line @typescript-eslint/no-unused-vars
  const draft = {
    id: "global", providerKeyHint: "", aiKeyId: null, updatedBy: null, updatedAt: new Date(), ...rest,
    providerKind: p.kind, providerBaseUrl: p.kind === "openai_compatible" ? p.baseUrl || null : null, providerModel: p.model, providerKeyEnc: keyEnc,
  };
  try {
    return NextResponse.json(await testSetting(draft));
  } catch (error) {
    return NextResponse.json({ ok: false, error: providerErrorMessage(error) });
  }
});
