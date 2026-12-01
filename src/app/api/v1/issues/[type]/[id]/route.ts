import { NextResponse } from "next/server";
import { parseIssueTopic } from "@/lib/issues";
import { allowsType } from "@/lib/media/keyScope";
import { resolveMediaType } from "@/lib/media/types";
import { apiPreflight, apiRoute, type ApiCaller } from "@/lib/server/apiKey";
import { sourceErrorResponse } from "@/lib/server/bank/errors";
import { findIssue, issueNews } from "@/lib/server/bank/issues";
import { findSocialIssue } from "@/lib/server/issueClusters/publicIssues";

type Context = { params: Promise<{ type: string; id: string }> };

// One issue within the API key's scope (an issue outside it is "not found").
//   GET /api/v1/issues/online/{id}?page=&source=&topik=   the issue, its news (20 per page, newest first) and busiest sources
//   GET /api/v1/issues/social/{id}                        the cluster with all its member post ids (`codes`, newest first)
export const OPTIONS = (req: Request) => apiPreflight(req);

const notFound = () => NextResponse.json({ error: "Isu tidak ditemukan" }, { status: 404 });

export const GET = apiRoute(async (req: Request, { params }: Context, { keyId, scope }: ApiCaller) => {
  const { type: rawType, id } = await params;
  const type = resolveMediaType(rawType);
  if (!type) return NextResponse.json({ error: "Jenis tidak dikenal: pakai social atau online" }, { status: 404 });
  if (!allowsType(scope, type)) return NextResponse.json({ error: `Kunci ini tidak punya akses ke media ${type}` }, { status: 403 });

  if (type === "social") {
    const issue = await findSocialIssue(keyId, id);
    return issue ? NextResponse.json({ type, issue }) : notFound();
  }

  if (!/^\d{1,18}$/.test(id)) return notFound();
  const query = new URL(req.url).searchParams;
  const topic = parseIssueTopic(query.get("topik"));
  if (!topic) return NextResponse.json({ error: "Parameter topik tidak valid: pakai nasional atau polisi" }, { status: 400 });
  const page = Math.max(1, Math.floor(Number(query.get("page"))) || 1);
  try {
    const issue = await findIssue(id, scope.keywords, topic);
    if (!issue) return notFound();
    return NextResponse.json({ type, issue, page, ...(await issueNews(id, page, query.get("source") || null)) });
  } catch (e) {
    return sourceErrorResponse(e, "v1/issues/online/detail");
  }
});
