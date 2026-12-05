import { revalidatePath, revalidateTag } from "next/cache";
import connectDB from "@/lib/db";
import type { SubmissionResult, SubmissionStepEvent } from "@/lib/agent/types";
import { JobApplication } from "@/lib/models";
import type {
  AgentApplicationRun,
  AgentFormField,
  AgentRunStatus,
  AgentStepLog,
} from "@/lib/models/models.types";

export function upsertAgentStep(
  steps: AgentStepLog[],
  next: SubmissionStepEvent,
): AgentStepLog[] {
  const entry: AgentStepLog = {
    key: next.key,
    label: next.label,
    ...(next.detail ? { detail: next.detail } : {}),
    status: next.status,
    timestamp: new Date(),
  };

  const index = steps.findIndex((step) => step.key === next.key);
  if (index === -1) return [...steps, entry];

  const updated = [...steps];
  updated[index] = entry;
  return updated;
}

export function sanitizeJobApplicationDto<T>(doc: T): T {
  if (!doc || typeof doc !== "object") return doc;
  const record = doc as Record<string, unknown>;
  if (record.agent && typeof record.agent === "object") {
    const agent = { ...(record.agent as Record<string, unknown>) };
    delete agent.kernelSessionId;
    return { ...record, agent } as T;
  }
  return doc;
}

export function invalidateBoardAndAgentCaches(userId: string): void {
  revalidateTag(`board-${userId}`, { expire: 0 });
  revalidatePath("/dashboard");
  revalidatePath("/agent");
}

export interface AgentRunPatch {
  applicationId: string;
  userId: string;
  runId: string;
  status?: AgentRunStatus;
  canAutoSubmit?: boolean;
  providerUsed?: "gemini" | "agnes";
  fitSummary?: string;
  blockReason?: string;
  error?: string;
  fields?: AgentFormField[];
  description?: string | null;
  step?: SubmissionStepEvent;
}

export async function updateAgentRunState(patch: AgentRunPatch) {
  await connectDB();
  const doc = await JobApplication.findOne({
    _id: patch.applicationId,
    userId: patch.userId,
  });

  if (!doc?.agent || doc.agent.runId !== patch.runId) {
    return null;
  }

  const agent = doc.agent as AgentApplicationRun;
  if (patch.status !== undefined) agent.status = patch.status;
  if (patch.canAutoSubmit !== undefined) {
    agent.canAutoSubmit = patch.canAutoSubmit;
  }
  if (patch.providerUsed !== undefined) agent.providerUsed = patch.providerUsed;
  if (patch.fitSummary !== undefined) agent.fitSummary = patch.fitSummary;
  if (patch.blockReason !== undefined) agent.blockReason = patch.blockReason;
  if (patch.error !== undefined) agent.error = patch.error;
  if (patch.fields !== undefined) agent.fields = patch.fields;
  if (patch.step) {
    agent.steps = upsertAgentStep(agent.steps ?? [], patch.step);
  }
  agent.updatedAt = new Date();

  if (patch.description && !doc.description?.trim()) {
    doc.description = patch.description.slice(0, 12_000);
  }

  doc.markModified("agent");
  await doc.save();
  return sanitizeJobApplicationDto(JSON.parse(JSON.stringify(doc)));
}

function formatAppliedSummaryNote(
  runId: string,
  fields: AgentFormField[],
): string {
  const marker = `[Agent Run ${runId.slice(0, 8)}]`;
  const lines = fields
    .filter((field) => field.answer !== null && field.answer !== undefined)
    .slice(0, 12)
    .map((field) => {
      const value = Array.isArray(field.answer)
        ? field.answer.join(", ")
        : typeof field.answer === "boolean"
          ? field.answer
            ? "Yes"
            : "No"
          : String(field.answer);
      return `- ${field.label}: ${value.slice(0, 160)}`;
    });

  return `${marker} Submitted via AI Agent:\n${lines.join("\n")}`;
}

export async function finalizeAgentSubmission({
  applicationId,
  userId,
  runId,
  result,
}: {
  applicationId: string;
  userId: string;
  runId: string;
  result: SubmissionResult;
}) {
  await connectDB();
  const doc = await JobApplication.findOne({
    _id: applicationId,
    userId,
  });

  if (!doc?.agent || doc.agent.runId !== runId) {
    return null;
  }

  const agent = doc.agent as AgentApplicationRun;
  const now = new Date();

  if (result.status === "submitted") {
    doc.status = "applied";
    if (!doc.appliedDate) doc.appliedDate = now;
    doc.columnEnteredAt = now;

    const existingTags: string[] = Array.isArray(doc.tags) ? doc.tags : [];
    if (!existingTags.includes("AI Applied")) {
      doc.tags = [...existingTags, "AI Applied"];
    }

    const summaryNote = formatAppliedSummaryNote(runId, agent.fields ?? []);
    const marker = `[Agent Run ${runId.slice(0, 8)}]`;
    if (!doc.notes?.includes(marker)) {
      doc.notes = doc.notes?.trim()
        ? `${doc.notes.trim()}\n\n${summaryNote}`
        : summaryNote;
    }

    agent.status = "applied";
    agent.submittedAt = now;
    agent.error = undefined;
    agent.blockReason = undefined;
    agent.liveViewUrl = undefined;
    agent.liveViewExpiresAt = undefined;
    agent.kernelSessionId = undefined;
    agent.steps = upsertAgentStep(agent.steps ?? [], {
      key: "submit_form",
      label: "Application submitted",
      detail: result.confirmationText,
      status: "done",
    });
    agent.updatedAt = now;

    doc.markModified("agent");
    await doc.save();
    invalidateBoardAndAgentCaches(userId);
    return sanitizeJobApplicationDto(JSON.parse(JSON.stringify(doc)));
  }

  if (result.status === "awaiting_captcha") {
    agent.status = "awaiting_captcha";
    agent.canAutoSubmit = true;
    agent.liveViewUrl = result.liveViewUrl;
    agent.liveViewExpiresAt = new Date(result.expiresAt);
    agent.kernelSessionId = result.sessionId;
    agent.blockReason = result.reason;
    agent.error = undefined;
    agent.steps = upsertAgentStep(agent.steps ?? [], {
      key: "submit_form",
      label: "Waiting for CAPTCHA verification",
      detail: result.reason,
      status: "warning",
    });
    agent.updatedAt = now;
    doc.markModified("agent");
    await doc.save();
    return sanitizeJobApplicationDto(JSON.parse(JSON.stringify(doc)));
  }

  if (result.status === "busy") {
    agent.status = "failed";
    agent.canAutoSubmit = true;
    agent.liveViewUrl = undefined;
    agent.liveViewExpiresAt = undefined;
    agent.kernelSessionId = undefined;
    agent.error = result.reason;
    agent.steps = upsertAgentStep(agent.steps ?? [], {
      key: "submit_form",
      label: "Cloud browser agents are busy",
      detail: result.reason,
      status: "warning",
    });
    agent.updatedAt = now;
    doc.markModified("agent");
    await doc.save();
    return sanitizeJobApplicationDto(JSON.parse(JSON.stringify(doc)));
  }

  if (result.status === "blocked") {
    agent.status = "blocked";
    agent.canAutoSubmit = false;
    agent.liveViewUrl = undefined;
    agent.liveViewExpiresAt = undefined;
    agent.kernelSessionId = undefined;
    agent.blockReason =
      result.reason ?? "Application submission was blocked by an external gate.";
    agent.error = undefined;
    agent.steps = upsertAgentStep(agent.steps ?? [], {
      key: "submit_form",
      label: "Submission paused",
      detail: agent.blockReason,
      status: "warning",
    });
    agent.updatedAt = now;
    doc.markModified("agent");
    await doc.save();
    return sanitizeJobApplicationDto(JSON.parse(JSON.stringify(doc)));
  }

  agent.status = "failed";
  agent.liveViewUrl = undefined;
  agent.liveViewExpiresAt = undefined;
  agent.kernelSessionId = undefined;
  agent.error = result.reason ?? "Application submission failed.";
  agent.steps = upsertAgentStep(agent.steps ?? [], {
    key: "submit_form",
    label: "Submission failed",
    detail: agent.error,
    status: "error",
  });
  agent.updatedAt = now;
  doc.markModified("agent");
  await doc.save();
  return sanitizeJobApplicationDto(JSON.parse(JSON.stringify(doc)));
}

export async function markAgentRunFailed({
  applicationId,
  userId,
  runId,
  message,
}: {
  applicationId: string;
  userId: string;
  runId: string;
  message: string;
}) {
  return updateAgentRunState({
    applicationId,
    userId,
    runId,
    status: "failed",
    error: message,
    step: {
      key: "error",
      label: "Agent run failed",
      detail: message,
      status: "error",
    },
  });
}
