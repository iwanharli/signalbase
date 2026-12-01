// A project's social media issues (clusters of its posts, worker `isu`) as the public API returns them.
import { prisma } from "../db";

/** Most issues in one list, highest score first (the same as the panel's issue list). */
export const PUBLIC_ISSUES_SHOWN = 30;

const FIELDS = {
  id: true, title: true, summary: true, posts: true, authors: true, negShare: true, growth: true, score: true, keywords: true,
  perDay: true, moods: true, samples: true, actors: true, targets: true, firstSeen: true, lastSeen: true, updatedAt: true,
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The project's current issues and when they were last recomputed. */
export async function listSocialIssues(projectId: string) {
  const issues = await prisma.issueCluster.findMany({
    where: { projectId, active: true }, orderBy: { score: "desc" }, take: PUBLIC_ISSUES_SHOWN, select: FIELDS,
  });
  const updatedAt = issues.reduce<Date | null>((max, issue) => (!max || issue.updatedAt > max ? issue.updatedAt : max), null);
  return { issues, updatedAt };
}

/** One current issue of the project; null for another project's issue, an old one, or a malformed id. */
export function findSocialIssue(projectId: string, id: string) {
  if (!UUID.test(id)) return Promise.resolve(null);
  return prisma.issueCluster.findFirst({ where: { id, projectId, active: true }, select: { ...FIELDS, codes: true } });
}
