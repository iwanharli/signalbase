import { NextResponse } from "next/server";
import { allowsType } from "@/lib/media/keyScope";
import { isMediaType } from "@/lib/media/types";
import { apiPreflight, apiRoute, type ApiCaller } from "@/lib/server/apiKey";
import { sourceErrorResponse } from "@/lib/server/bank/errors";
import { itemTwinGroups } from "@/lib/server/media/visual";

// The same picture used by other posts: for each item asked about, the near-duplicate groups of its images (the media
// worker's dHash groups) and how many items in the key's scope use each group. For other apps to spot a picture spread
// by many accounts. Only items in the key's scope are answered; images not analysed yet have no group.
//   GET /api/v1/media/{social|online}/twins?codes=<code>,<code>,…   (at most MAX_CODES)
const MAX_CODES = 200;

type Context = { params: Promise<{ type: string }> };

export const OPTIONS = (req: Request) => apiPreflight(req);

export const GET = apiRoute(async (req: Request, { params }: Context, { keyId, scope }: ApiCaller) => {
  const { type } = await params;
  if (!isMediaType(type)) return NextResponse.json({ error: "Tipe media tidak dikenal: pakai social atau online" }, { status: 404 });
  if (!allowsType(scope, type)) return NextResponse.json({ error: `Kunci ini tidak punya akses ke media ${type}` }, { status: 403 });
  const codes = [...new Set((new URL(req.url).searchParams.get("codes") ?? "").split(",").map((c) => c.trim()).filter(Boolean))];
  if (!codes.length) return NextResponse.json({ error: "Parameter codes wajib diisi" }, { status: 400 });
  if (codes.length > MAX_CODES) return NextResponse.json({ error: `Paling banyak ${MAX_CODES} kode per permintaan` }, { status: 400 });
  if (codes.some((c) => c.length > 128)) return NextResponse.json({ error: "Kode tidak valid" }, { status: 400 });
  try {
    return NextResponse.json({ items: await itemTwinGroups(type, codes, keyId) });
  } catch (e) {
    return sourceErrorResponse(e, "v1/media twins");
  }
});
