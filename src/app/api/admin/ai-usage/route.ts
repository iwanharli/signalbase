import { NextResponse } from "next/server";
import type { UsageResponse } from "@/lib/ai/usage";
import { importLegacyKeys } from "@/lib/server/ai/keys";
import { usageRows } from "@/lib/server/ai/usage";
import { adminRoute } from "@/lib/server/auth";
import { liveUsdToIdr } from "@/lib/server/exchangeRate";

const RANGES = new Set([7, 30, 90, 365]);

// The AI usage record (admins only, see ADMIN_ONLY): every AI call per Jakarta day, key, project, feature and model.
export const GET = adminRoute(async (req: Request) => {
  const asked = Number(new URL(req.url).searchParams.get("days") ?? 30);
  const days = RANGES.has(asked) ? asked : 30;
  await importLegacyKeys(); // usage written before keys were recorded gets its key first
  const from = new Date(`${new Date(Date.now() - (days - 1) * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })}T00:00:00+07:00`);
  const [rows, usdToIdr] = await Promise.all([usageRows(from), liveUsdToIdr()]);
  const body: UsageResponse = { from: from.toISOString(), to: new Date().toISOString(), currency: "USD", usdToIdr, rows };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
});
