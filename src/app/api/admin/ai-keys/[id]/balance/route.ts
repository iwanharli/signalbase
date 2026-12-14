import { NextResponse } from "next/server";
import { providerBalance } from "@/lib/server/ai/balance";
import { AiKeyError, findKey } from "@/lib/server/ai/keys";
import { providerErrorMessage } from "@/lib/server/ai/providers";
import { adminRoute } from "@/lib/server/auth";
import { recordKeyBalance } from "@/lib/server/ai/usage";

type Context = { params: Promise<{ id: string }> };

// The key's credit at its provider right now (DeepSeek only; others link to their billing page), also kept in its history.
export const GET = adminRoute(async (_req: Request, { params }: Context) => {
  const { id } = await params;
  try {
    const key = await findKey(id);
    const balance = await providerBalance({ kind: key.kind === "anthropic" ? "anthropic" : "openai_compatible", baseUrl: key.baseUrl, model: "", apiKeyEnc: key.keyEnc });
    await recordKeyBalance(key.id, balance);
    return NextResponse.json(balance, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof AiKeyError ? e.message : providerErrorMessage(e) }, { status: e instanceof AiKeyError ? 404 : 502 });
  }
});
