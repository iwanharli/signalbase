import { NextResponse } from "next/server";
import { labelAiTestSchema } from "@/lib/ai/labelAi";
import { validationError } from "@/lib/server/ai/admin";
import { labelAiBlocked, labelAiConfig, LabelAiError, labelAiKey, labelAiPlanProblem } from "@/lib/server/ai/labelAi";
import { testProvider } from "@/lib/server/ai/testProvider";
import { adminRoute } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";

type Context = { params: Promise<{ id: string }> };

const fail = (error: string, status = 200) => NextResponse.json({ ok: false, ms: 0, error }, { status });

// Tests the form's provider with the typed key, or with this project's stored key when the field is empty.
export const POST = adminRoute(async (req: Request, { params }: Context, _username, user) => {
  const { id } = await params;
  const blocked = await labelAiBlocked(user, id);
  if (blocked) return fail(blocked, 403);
  const parsed = labelAiTestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error, "Data penyedia tidak valid");
  const { provider, model } = parsed.data;
  const planProblem = await labelAiPlanProblem(user, model);
  if (planProblem) return fail(planProblem, 403);
  try {
    const { keyEnc } = await labelAiKey(parsed.data, await prisma.labelAi.findUnique({ where: { projectId: id } }));
    return testProvider(labelAiConfig(provider, model, keyEnc));
  } catch (error) {
    if (error instanceof LabelAiError) return fail(error.message);
    throw error;
  }
});
