import { NextResponse } from "next/server";
import { parseIssueTopic } from "@/lib/issues";
import { allowsType } from "@/lib/media/keyScope";
import { resolveMediaType } from "@/lib/media/types";
import { SNA_FLOWS, type SnaFlow, type SnaView } from "@/lib/sna";
import { apiPreflight, apiRoute, type ApiCaller } from "@/lib/server/apiKey";
import { sourceErrorResponse } from "@/lib/server/bank/errors";
import { findIssue } from "@/lib/server/bank/issues";
import { findSocialIssue } from "@/lib/server/issueClusters/publicIssues";
import { onlineIssueGraph, socialIssueGraph } from "@/lib/server/issueNetwork";

type Context = { params: Promise<{ type: string; id: string }> };

// The network (topology) of one issue within the API key's scope, every node (no limit), as the panel's "Jaringan isu".
//   GET /api/v1/issues/social/{id}/network?view=isu|mention&flow=langsung|mention|rantai|gelombang
//       isu: the issue and the accounts posting in it, hung together by `flow` (see lib/sna buildIssueGraph);
//       mention: who mentions whom among the issue's posts (flow ignored)
//   GET /api/v1/issues/online/{id}/network?topik=   the issue, its outlets and their journalists, plus the topics and
//       provinces of its news (ontology)
export const OPTIONS = (req: Request) => apiPreflight(req);

const notFound = () => NextResponse.json({ error: "Isu tidak ditemukan" }, { status: 404 });

export const GET = apiRoute(async (req: Request, { params }: Context, { keyId, scope }: ApiCaller) => {
  const { type: rawType, id } = await params;
  const type = resolveMediaType(rawType);
  if (!type) return NextResponse.json({ error: "Jenis tidak dikenal: pakai social atau online" }, { status: 404 });
  if (!allowsType(scope, type)) return NextResponse.json({ error: `Kunci ini tidak punya akses ke media ${type}` }, { status: 403 });
  const query = new URL(req.url).searchParams;

  try {
    if (type === "social") {
      const view = (query.get("view") ?? "isu") as SnaView;
      if (view !== "isu" && view !== "mention") return NextResponse.json({ error: "Parameter view tidak valid: pakai isu atau mention" }, { status: 400 });
      const flow = (query.get("flow") ?? "langsung") as SnaFlow;
      if (!SNA_FLOWS.some((f) => f.value === flow)) return NextResponse.json({ error: "Parameter flow tidak valid: pakai langsung, mention, rantai, atau gelombang" }, { status: 400 });
      const issue = await findSocialIssue(keyId, id);
      if (!issue) return notFound();
      const title = issue.title ?? issue.keywords.slice(0, 4).join(", ");
      const sna = await socialIssueGraph(id, { title, codes: issue.codes }, scope, view, flow);
      return NextResponse.json({ type, id, view, ...(view === "isu" ? { flow } : {}), sna });
    }

    if (!/^\d{1,18}$/.test(id)) return notFound();
    const topic = parseIssueTopic(query.get("topik"));
    if (!topic) return NextResponse.json({ error: "Parameter topik tidak valid: pakai nasional atau polisi" }, { status: 400 });
    const issue = await findIssue(id, scope.keywords, topic);
    if (!issue) return notFound();
    return NextResponse.json({ type, id, ...(await onlineIssueGraph(issue)) });
  } catch (e) {
    return sourceErrorResponse(e, `v1/issues/${type}/network`);
  }
});
