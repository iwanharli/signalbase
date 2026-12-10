import { NextResponse } from "next/server";
import { relatedOntology } from "@/lib/issueNetwork";
import { allowsType } from "@/lib/media/keyScope";
import { buildOntology, parseOntDays } from "@/lib/ontology";
import { apiPreflight, apiRoute, type ApiCaller } from "@/lib/server/apiKey";
import { sourceErrorResponse } from "@/lib/server/bank/errors";
import { projectIssues } from "@/lib/server/issueClusters/ews";

// The project's ontology, as the panel's Ontologi page: its social media issues (clusters of its posts) seen in the last
// `days` days, the actors and targets they name, and the graph joining them (actor → issue → target).
//   GET /api/v1/ontology?days=1|3|7|14|30            every issue (default 7 days)
//   GET /api/v1/ontology?days=…&issue=<issue id>     that issue and the other issues naming one of its actors or targets
export const OPTIONS = (req: Request) => apiPreflight(req);

export const GET = apiRoute(async (req: Request, _ctx: unknown, { keyId, scope }: ApiCaller) => {
  if (!allowsType(scope, "social")) return NextResponse.json({ error: "Kunci ini tidak punya akses ke media social" }, { status: 403 });
  const query = new URL(req.url).searchParams;
  const days = parseOntDays(query.get("days"));
  if (days === null) return NextResponse.json({ error: "Parameter days tidak valid: pakai 1, 3, 7, 14, atau 30" }, { status: 400 });
  const issueId = query.get("issue")?.trim() || null;
  try {
    const all = await projectIssues(keyId, days);
    if (!issueId) return NextResponse.json({ days, issues: all, graph: buildOntology(all) });
    const graph = relatedOntology(all, issueId);
    if (!graph.nodes.length) return NextResponse.json({ error: "Isu tidak ditemukan dalam periode ini" }, { status: 404 });
    const shown = new Set(graph.nodes.filter((n) => n.kind === "issue").map((n) => n.id.slice(2)));
    return NextResponse.json({ days, issue: issueId, issues: all.filter((i) => shown.has(i.id)), graph });
  } catch (e) {
    return sourceErrorResponse(e, "v1/ontology");
  }
});
