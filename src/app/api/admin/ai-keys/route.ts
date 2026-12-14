import { NextResponse } from "next/server";
import { aiKeyCreateSchema } from "@/lib/ai/keys";
import { validationError } from "@/lib/server/ai/admin";
import { AiKeyError, createKey, listKeys } from "@/lib/server/ai/keys";
import { adminRoute } from "@/lib/server/auth";

// The AI key list (admins only, see ADMIN_ONLY): every provider key, where it is used, never the key itself.
export const GET = adminRoute(async () => NextResponse.json(await listKeys(), { headers: { "Cache-Control": "no-store" } }));

export const POST = adminRoute(async (req: Request, _ctx, username) => {
  const parsed = aiKeyCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error, "Data key tidak valid");
  try {
    const key = await createKey(parsed.data, username);
    return NextResponse.json({ id: key.id });
  } catch (e) {
    if (e instanceof AiKeyError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
});
