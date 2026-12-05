import { eventType, Inngest, staticSchema } from "inngest";

export interface AgentApplyEventData {
  [key: string]: unknown;
  applicationId: string;
  userId: string;
  runId: string;
}

export const agentPrepareEvent = eventType("agent/apply.prepare", {
  schema: staticSchema<AgentApplyEventData>(),
});

export const agentSubmitEvent = eventType("agent/apply.submit", {
  schema: staticSchema<AgentApplyEventData>(),
});

export const agentCaptchaResolvedEvent = eventType("agent/apply.captcha-resolved", {
  schema: staticSchema<AgentApplyEventData>(),
});

export const inngest = new Inngest({
  id: "kanscout",
});
