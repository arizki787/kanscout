import type { NextRequest } from "next/server";
import { resolveAgentCaptchaSession } from "@/lib/agent/application-service";
import { getSession } from "@/lib/auth/auth";

export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/agent/applications/[id]/captcha">,
) {
  const session = await getSession();
  if (!session?.user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const action =
    typeof body === "object" &&
    body !== null &&
    "action" in body &&
    ((body as { action?: unknown }).action === "complete" ||
      (body as { action?: unknown }).action === "cancel")
      ? (body as { action: "complete" | "cancel" }).action
      : null;

  if (!action) {
    return Response.json(
      { error: "Invalid action. Expected 'complete' or 'cancel'." },
      { status: 400 },
    );
  }

  const result = await resolveAgentCaptchaSession({
    applicationId: id,
    userId: session.user.id,
    action,
  });

  if ("error" in result) {
    return Response.json({ error: result.error }, { status: result.status });
  }

  return Response.json({ data: result.data }, { status: result.status });
}
