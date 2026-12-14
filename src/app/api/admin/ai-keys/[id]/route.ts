import { NextResponse } from "next/server";
import { aiKeyUpdateSchema } from "@/lib/ai/keys";
import { validationError } from "@/lib/server/ai/admin";
import { AiKeyError, deleteKey, updateKey } from "@/lib/server/ai/keys";
import { adminRoute } from "@/lib/server/auth";

type Context = { params: Promise<{ id: string }> };
const failed = (e: unknown) => {
  if (e instanceof AiKeyError) return NextResponse.json({ error: e.message }, { status: 400 });
  throw e;
};

// Renames a key or replaces its secret; a new secret reaches every project and setting that uses the key.
export const PATCH = adminRoute(async (req: Request, { params }: Context, username) => {
  const { id } = await params;
  const parsed = aiKeyUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error, "Data key tidak valid");
  try {
    await updateKey(id, parsed.data, username);
    return NextResponse.json({ ok: true });
  } catch (e) { return failed(e); }
});

// Deletes a key nothing uses.
export const DELETE = adminRoute(async (_req: Request, { params }: Context) => {
  const { id } = await params;
  try {
    await deleteKey(id);
    return NextResponse.json({ ok: true });
  } catch (e) { return failed(e); }
});
