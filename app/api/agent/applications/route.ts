import {
  initiateAgentPrepare,
  listAgentApplicationsForUser,
  type StartPrepareInput,
} from "@/lib/agent/application-service";
import { getSession } from "@/lib/auth/auth";

export async function GET() {
  const session = await getSession();
  if (!session?.user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const data = await listAgentApplicationsForUser(session.user.id);
    return Response.json(data);
  } catch (error) {
    console.error("[Agent Applications] Failed to list runs:", error);
    return Response.json(
      { error: "Unable to load agent application status." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const session = await getSession();
  if (!session?.user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const result = await initiateAgentPrepare({
    userId: session.user.id,
    sessionUser: {
      name: session.user.name,
      email: session.user.email,
    },
    job: body as StartPrepareInput,
  });

  if ("error" in result) {
    return Response.json(
      {
        error: result.error,
        ...(result.missing ? { missing: result.missing } : {}),
      },
      { status: result.status },
    );
  }

  return Response.json(
    {
      data: result.data,
      alreadyInProgress: Boolean(result.alreadyInProgress),
    },
    { status: result.status },
  );
}
