import type { NextRequest } from "next/server";
import {
  initiateAgentSubmit,
  type ReviewedFieldPatch,
} from "@/lib/agent/application-service";
import { getSession } from "@/lib/auth/auth";

export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/agent/applications/[id]/submit">,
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

  const fields =
    typeof body === "object" &&
    body !== null &&
    "fields" in body &&
    Array.isArray((body as { fields?: unknown }).fields)
      ? ((body as { fields: ReviewedFieldPatch[] }).fields)
      : [];

  const result = await initiateAgentSubmit({
    applicationId: id,
    userId: session.user.id,
    sessionUser: {
      name: session.user.name,
      email: session.user.email,
    },
    reviewedFields: fields,
  });

  if ("error" in result) {
    return Response.json(
      {
        error: result.error,
        ...(result.missingProfile
          ? { missingProfile: result.missingProfile }
          : {}),
        ...(result.missingFields
          ? { missingFields: result.missingFields }
          : {}),
      },
      { status: result.status },
    );
  }

  return Response.json({ data: result.data }, { status: result.status });
}
