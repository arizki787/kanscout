import { serve } from "inngest/next";
import { inngest } from "@/lib/inngest/client";
import {
  agentPrepareApplication,
  agentSubmitApplication,
} from "@/lib/inngest/functions/agent-apply";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [agentPrepareApplication, agentSubmitApplication],
});
