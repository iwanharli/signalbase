import { NextResponse } from "next/server";
import { adminRoute, visibleKeys } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { keywordCounts } from "@/lib/server/keywordCounts";
import { matchProgress } from "@/lib/server/projectMatches";
import type { MediaType } from "@/lib/media/types";

const DAYS = 30;
const WAIT_MS = 1500;

export type ProjectCount = { social: number | null; online: number | null } | { pending: true; matching: Partial<Record<MediaType, number>> };

// Items each active project reads from the source bank over the last 30 days: the "Semua" total of its Kata kunci tab
// (lib/server/keywordCounts.ts, cached and warmed with the overview). A count not ready within WAIT_MS keeps running in
// the background and answers { pending } with the keyword-matching progress, so the list never waits on it.
export const GET = adminRoute(async (_req: Request, _ctx, _username, user) => {
  const projects = await prisma.project.findMany({
    where: { revokedAt: null, ...(user.role === "user" ? visibleKeys(user.id) : {}) },
    select: { id: true },
  });
  const entries = await Promise.all(projects.map(async ({ id }): Promise<[string, ProjectCount]> => {
    const work = keywordCounts(id, DAYS);
    const done = await Promise.race([work.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), WAIT_MS))]);
    if (done) return [id, done.total];
    work.catch(() => undefined); // keeps counting; a failure is retried on the next call
    return [id, { pending: true, matching: await matchProgress(id).catch(() => ({})) }];
  }));
  return NextResponse.json(Object.fromEntries(entries));
});
