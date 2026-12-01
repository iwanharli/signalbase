import { NextResponse } from "next/server";
import { parseIssueDays, parseIssueTopic, type IssueDays } from "@/lib/issues";
import { allowsType } from "@/lib/media/keyScope";
import { resolveMediaType } from "@/lib/media/types";
import { apiPreflight, apiRoute, type ApiCaller } from "@/lib/server/apiKey";
import { sourceErrorResponse } from "@/lib/server/bank/errors";
import { listIssues } from "@/lib/server/bank/issues";
import { listSocialIssues } from "@/lib/server/issueClusters/publicIssues";

type Context = { params: Promise<{ type: string }> };

// Issues within the API key's scope.
//   GET /api/v1/issues/online?days=3|7|14|30&topik=nasional|polisi   news issues whose title names one of the key's keywords
//   GET /api/v1/issues/social                                       the project's own clusters of posts (recomputed hourly)
export const OPTIONS = (req: Request) => apiPreflight(req);

export const GET = apiRoute(async (req: Request, { params }: Context, { keyId, scope, historyDays }: ApiCaller) => {
  const type = resolveMediaType((await params).type);
  if (!type) return NextResponse.json({ error: "Jenis tidak dikenal: pakai social atau online" }, { status: 404 });
  if (!allowsType(scope, type)) return NextResponse.json({ error: `Kunci ini tidak punya akses ke media ${type}` }, { status: 403 });

  if (type === "social") return NextResponse.json({ type, ...(await listSocialIssues(keyId)) });

  const query = new URL(req.url).searchParams;
  const requested = parseIssueDays(query.get("days"));
  if (!requested) return NextResponse.json({ error: "Parameter days tidak valid: pakai 3, 7, 14, atau 30" }, { status: 400 });
  const topic = parseIssueTopic(query.get("topik"));
  if (!topic) return NextResponse.json({ error: "Parameter topik tidak valid: pakai nasional atau polisi" }, { status: 400 });
  // A plan's history window also limits how far back issues go.
  const days = historyDays ? (Math.min(requested, historyDays) as IssueDays) : requested;
  try {
    return NextResponse.json({ type, days, topic, issues: await listIssues(days, scope.keywords, topic) });
  } catch (e) {
    return sourceErrorResponse(e, "v1/issues/online");
  }
});
