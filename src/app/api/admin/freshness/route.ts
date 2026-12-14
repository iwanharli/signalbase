import { NextResponse } from "next/server";
import { freshnessList } from "@/lib/media/freshness";
import { adminRoute } from "@/lib/server/auth";
import { sourceErrorResponse } from "@/lib/server/bank/errors";
import { dataFreshness } from "@/lib/server/bank/freshness";

// Staff only: when the collector last put data into the source database, per platform, with a status (ok, late, stopped).
export const GET = adminRoute(async (_req: Request, _ctx, _username, user) => {
  if (user.role === "user") return NextResponse.json({ error: "Khusus admin" }, { status: 403 });
  try {
    const now = new Date();
    return NextResponse.json({ platforms: freshnessList(await dataFreshness(), now), at: now.toISOString() });
  } catch (e) {
    return sourceErrorResponse(e, "freshness");
  }
});
