import { NextResponse } from "next/server";
import { AiKeyError, findKey } from "@/lib/server/ai/keys";
import { adminRoute } from "@/lib/server/auth";
import { decryptSecret } from "@/lib/server/secrets";

type Context = { params: Promise<{ id: string }> };

// The key in full, so an admin can copy it. Admins only (ADMIN_ONLY and isSecretPath), never cached.
export const GET = adminRoute(async (_req: Request, { params }: Context) => {
  const { id } = await params;
  try {
    return NextResponse.json({ apiKey: decryptSecret((await findKey(id)).keyEnc) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof AiKeyError ? e.message : "API key tersimpan tidak bisa dibaca" }, { status: e instanceof AiKeyError ? 404 : 500 });
  }
});
