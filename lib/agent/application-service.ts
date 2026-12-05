import crypto from "node:crypto";
import mongoose from "mongoose";
import { parseAllowedScoutedUrl } from "@/lib/agent/inspect-form";
import {
  validateProfileForPrepare,
  validateProfileForSubmit,
  type SessionUserLike,
} from "@/lib/agent/profile-prerequisites";
import {
  finalizeAgentSubmission,
  sanitizeJobApplicationDto,
  upsertAgentStep,
} from "@/lib/agent/run-helpers";
import {
  deleteKernelBrowserSafe,
  verifyOrCompleteLiveSubmission,
} from "@/lib/agent/submit-form";
import connectDB from "@/lib/db";
import {
  agentCaptchaResolvedEvent,
  agentPrepareEvent,
  agentSubmitEvent,
  inngest,
} from "@/lib/inngest/client";
import { JobApplication, Profile } from "@/lib/models";
import type {
  AgentApplicationRun,
  AgentFormField,
  JobApplication as JobApplicationDto,
} from "@/lib/models/models.types";

export interface StartPrepareInput {
  title: string;
  company: string;
  location: string;
  url: string;
  source: string;
  description?: string | null;
}

export interface AgentApplicationsListResponse {
  applications: JobApplicationDto[];
  hasResumePdf: boolean;
  resumeFileName: string | null;
  resumeFileSize: number | null;
}

export interface ReviewedFieldPatch {
  id: string;
  answer: string | string[] | boolean | null;
}

const IN_PROGRESS_STATUSES = new Set([
  "queued",
  "inspecting",
  "reasoning",
  "submitting",
  "awaiting_captcha",
]);

function isValidReviewedAnswer(
  field: AgentFormField,
  rawAnswer: unknown,
): AgentFormField["answer"] {
  if (rawAnswer === null || rawAnswer === undefined) return null;

  switch (field.type) {
    case "boolean":
      return typeof rawAnswer === "boolean" ? rawAnswer : null;
    case "multiselect": {
      if (!Array.isArray(rawAnswer)) return null;
      const valid = rawAnswer
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => {
          if (!item) return false;
          if (!field.options?.length) return true;
          return field.options.some((opt) => opt.value === item);
        });
      return valid.length > 0 ? [...new Set(valid)] : null;
    }
    case "select": {
      if (typeof rawAnswer !== "string") return null;
      const trimmed = rawAnswer.trim();
      if (!trimmed) return null;
      if (field.options?.length) {
        const match = field.options.find((opt) => opt.value === trimmed);
        return match ? match.value : null;
      }
      return trimmed;
    }
    default: {
      if (typeof rawAnswer !== "string") return null;
      const trimmed = rawAnswer.trim();
      return trimmed.length > 0 ? trimmed.slice(0, 4000) : null;
    }
  }
}

function answersEqual(
  a: AgentFormField["answer"],
  b: AgentFormField["answer"],
): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, idx) => v === b[idx]);
  }
  return a === b;
}

export async function listAgentApplicationsForUser(
  userId: string,
): Promise<AgentApplicationsListResponse> {
  await connectDB();

  const [rawApps, profile] = await Promise.all([
    JobApplication.find({
      userId,
      "agent.runId": { $exists: true },
    })
      .sort({ "agent.updatedAt": -1 })
      .limit(20)
      .lean(),
    Profile.findOne({ userId })
      .select("resume.storagePath resume.fileName resume.fileSize")
      .lean(),
  ]);

  const typedProfile = profile as {
    resume?: { storagePath?: string; fileName?: string; fileSize?: number };
  } | null;

  return {
    applications: (
      JSON.parse(JSON.stringify(rawApps)) as JobApplicationDto[]
    ).map(sanitizeJobApplicationDto),
    hasResumePdf: Boolean(typedProfile?.resume?.storagePath),
    resumeFileName: typedProfile?.resume?.fileName ?? null,
    resumeFileSize: typedProfile?.resume?.fileSize ?? null,
  };
}

export async function initiateAgentPrepare({
  userId,
  sessionUser,
  job,
}: {
  userId: string;
  sessionUser: SessionUserLike;
  job: StartPrepareInput;
}): Promise<
  | { status: 202; data: JobApplicationDto; alreadyInProgress?: boolean }
  | { status: 200; data: JobApplicationDto; alreadyInProgress: true }
  | { status: 400 | 409 | 503; error: string; missing?: string[] }
> {
  if (
    !job ||
    typeof job.title !== "string" ||
    !job.title.trim() ||
    job.title.length > 200 ||
    typeof job.company !== "string" ||
    !job.company.trim() ||
    job.company.length > 200 ||
    typeof job.location !== "string" ||
    job.location.length > 200 ||
    typeof job.url !== "string" ||
    job.url.length > 2_000
  ) {
    return { status: 400, error: "Invalid job details." };
  }

  let parsedUrl: URL;
  let source: string;
  try {
    const parsed = parseAllowedScoutedUrl(job.url);
    parsedUrl = parsed.url;
    source = parsed.source;
  } catch (err) {
    return {
      status: 400,
      error: err instanceof Error ? err.message : "Invalid job URL.",
    };
  }

  if (job.source !== source) {
    return { status: 400, error: "Job source does not match the job URL." };
  }

  await connectDB();

  const profile = await Profile.findOne({ userId })
    .select("personalInfo skills workExperience resume")
    .lean();

  const prereq = validateProfileForPrepare(profile, sessionUser);
  if (!prereq.valid) {
    return {
      status: 400,
      error: `Complete your profile before using AI Apply: missing ${prereq.missing.join(", ")}.`,
      missing: prereq.missing,
    };
  }

  const existing = await JobApplication.findOne({
    userId,
    jobUrl: parsedUrl.href,
  });

  if (
    existing?.status === "applied" ||
    existing?.agent?.status === "applied"
  ) {
    return {
      status: 409,
      error: "You have already applied to this job.",
    };
  }

  if (
    existing?.agent?.status &&
    IN_PROGRESS_STATUSES.has(existing.agent.status)
  ) {
    return {
      status: 200,
      data: sanitizeJobApplicationDto(
        JSON.parse(JSON.stringify(existing)) as JobApplicationDto,
      ),
      alreadyInProgress: true,
    };
  }

  const runId = crypto.randomUUID();
  const now = new Date();
  const initialAgent: AgentApplicationRun = {
    runId,
    status: "queued",
    canAutoSubmit: true,
    fields: [],
    steps: [
      {
        key: "queued",
        label: "Queued agent preparation",
        status: "done",
        timestamp: now,
      },
    ],
    startedAt: now,
    updatedAt: now,
  };

  let doc;
  if (existing) {
    existing.company = job.company.trim();
    existing.position = job.title.trim();
    existing.location = job.location.trim() || existing.location || "See listing";
    existing.source = source as JobApplicationDto["source"];
    if (job.description?.trim() && !existing.description?.trim()) {
      existing.description = job.description.trim().slice(0, 12_000);
    }
    existing.agent = initialAgent;
    existing.markModified("agent");
    doc = await existing.save();
  } else {
    doc = await JobApplication.create({
      userId,
      company: job.company.trim(),
      position: job.title.trim(),
      location: job.location.trim() || "See listing",
      jobUrl: parsedUrl.href,
      source,
      status: "wishlist",
      description: job.description?.trim().slice(0, 12_000),
      columnEnteredAt: now,
      order: 0,
      agent: initialAgent,
    });
  }

  const applicationId = doc._id.toString();

  try {
    await inngest.send(
      agentPrepareEvent.create({
        applicationId,
        userId,
        runId,
      }),
    );
  } catch (err) {
    const message =
      err instanceof Error
        ? `Could not enqueue background agent (${err.message}). Make sure the Inngest dev server is running (pnpm dev:inngest).`
        : "Could not enqueue background agent.";
    doc.agent.status = "failed";
    doc.agent.error = message;
    doc.agent.steps = upsertAgentStep(doc.agent.steps, {
      key: "enqueue",
      label: "Failed to dispatch background worker",
      detail: message,
      status: "error",
    });
    doc.agent.updatedAt = new Date();
    doc.markModified("agent");
    await doc.save();
    return { status: 503, error: message };
  }

  return {
    status: 202,
    data: sanitizeJobApplicationDto(
      JSON.parse(JSON.stringify(doc)) as JobApplicationDto,
    ),
  };
}

export async function initiateAgentSubmit({
  applicationId,
  userId,
  sessionUser,
  reviewedFields,
}: {
  applicationId: string;
  userId: string;
  sessionUser: SessionUserLike;
  reviewedFields: ReviewedFieldPatch[];
}): Promise<
  | { status: 202; data: JobApplicationDto }
  | {
      status: 400 | 404 | 409 | 429 | 503;
      error: string;
      missingProfile?: string[];
      missingFields?: string[];
    }
> {
  if (!mongoose.Types.ObjectId.isValid(applicationId)) {
    return { status: 400, error: "Invalid application ID." };
  }

  await connectDB();

  const [doc, profile, activeBrowserCount] = await Promise.all([
    JobApplication.findOne({ _id: applicationId, userId }),
    Profile.findOne({ userId })
      .select("personalInfo skills workExperience resume")
      .lean(),
    JobApplication.countDocuments({
      "agent.status": { $in: ["submitting", "awaiting_captcha"] },
    }),
  ]);

  if (!doc || !doc.agent) {
    return { status: 404, error: "Agent application run not found." };
  }

  const agent = doc.agent as AgentApplicationRun;
  if (agent.status === "applied" || doc.status === "applied") {
    return { status: 409, error: "This application has already been submitted." };
  }
  if (agent.status === "submitting" || agent.status === "awaiting_captcha") {
    return { status: 409, error: "This application is already being submitted." };
  }
  const maxConcurrent = Math.max(
    1,
    Number.parseInt(process.env.KERNEL_MAX_CONCURRENT_SESSIONS ?? "3", 10) || 3,
  );
  if (activeBrowserCount >= maxConcurrent) {
    return {
      status: 429,
      error:
        "All cloud browser agents are currently busy. Please finish any active verification or try again in a moment.",
    };
  }
  if (!agent.canAutoSubmit) {
    return {
      status: 409,
      error:
        agent.blockReason ??
        "Automatic submission is not available for this posting.",
    };
  }
  if (agent.status !== "ready_for_review" && agent.status !== "failed") {
    return {
      status: 409,
      error: "Agent is still preparing this application. Please wait a moment.",
    };
  }

  const patchById = new Map(
    (Array.isArray(reviewedFields) ? reviewedFields : []).map((f) => [
      f.id,
      f.answer,
    ]),
  );

  const mergedFields: AgentFormField[] = (agent.fields ?? []).map((field) => {
    if (!patchById.has(field.id)) return field;
    const normalized = isValidReviewedAnswer(field, patchById.get(field.id));
    const changed = !answersEqual(field.answer, normalized);
    return {
      ...field,
      answer: normalized,
      source:
        normalized === null
          ? "missing"
          : changed
            ? "user"
            : field.source,
    };
  });

  const submitCheck = validateProfileForSubmit(
    profile,
    sessionUser,
    mergedFields,
  );
  if (!submitCheck.valid) {
    const parts: string[] = [];
    if (submitCheck.missingProfile.length > 0) {
      parts.push(`Missing profile requirements: ${submitCheck.missingProfile.join(", ")}`);
    }
    if (submitCheck.missingFields.length > 0) {
      parts.push(`Missing required answers: ${submitCheck.missingFields.join(", ")}`);
    }
    return {
      status: 400,
      error: parts.join(". "),
      missingProfile: submitCheck.missingProfile,
      missingFields: submitCheck.missingFields,
    };
  }

  agent.fields = mergedFields;
  agent.status = "submitting";
  agent.error = undefined;
  agent.steps = upsertAgentStep(agent.steps ?? [], {
    key: "approved",
    label: "Approved by user — starting submission",
    status: "done",
  });
  agent.updatedAt = new Date();
  doc.markModified("agent");
  await doc.save();

  try {
    await inngest.send(
      agentSubmitEvent.create({
        applicationId: doc._id.toString(),
        userId,
        runId: agent.runId,
      }),
    );
  } catch (err) {
    const message =
      err instanceof Error
        ? `Could not enqueue submission worker (${err.message}). Make sure the Inngest dev server is running (pnpm dev:inngest).`
        : "Could not enqueue submission worker.";
    agent.status = "failed";
    agent.error = message;
    agent.steps = upsertAgentStep(agent.steps ?? [], {
      key: "submit_form",
      label: "Failed to dispatch submission worker",
      detail: message,
      status: "error",
    });
    agent.updatedAt = new Date();
    doc.markModified("agent");
    await doc.save();
    return { status: 503, error: message };
  }

  return {
    status: 202,
    data: sanitizeJobApplicationDto(
      JSON.parse(JSON.stringify(doc)) as JobApplicationDto,
    ),
  };
}

export async function resolveAgentCaptchaSession({
  applicationId,
  userId,
  action,
}: {
  applicationId: string;
  userId: string;
  action: "complete" | "cancel";
}): Promise<
  | { status: 200; data: JobApplicationDto }
  | { status: 400 | 404 | 409; error: string }
> {
  if (!mongoose.Types.ObjectId.isValid(applicationId)) {
    return { status: 400, error: "Invalid application ID." };
  }

  await connectDB();
  const doc = await JobApplication.findOne({ _id: applicationId, userId });
  if (!doc?.agent) {
    return { status: 404, error: "Agent application run not found." };
  }

  const agent = doc.agent as AgentApplicationRun;
  if (agent.status !== "awaiting_captcha" || !agent.kernelSessionId) {
    return {
      status: 409,
      error: "No active CAPTCHA verification session for this application.",
    };
  }

  const sessionId = agent.kernelSessionId;
  const runId = agent.runId;

  if (action === "cancel") {
    await deleteKernelBrowserSafe(sessionId);
    agent.status = "ready_for_review";
    agent.canAutoSubmit = true;
    agent.liveViewUrl = undefined;
    agent.liveViewExpiresAt = undefined;
    agent.kernelSessionId = undefined;
    agent.blockReason = undefined;
    agent.error = undefined;
    agent.steps = upsertAgentStep(agent.steps ?? [], {
      key: "submit_form",
      label: "Live verification cancelled — ready to retry",
      status: "warning",
    });
    agent.updatedAt = new Date();
    doc.markModified("agent");
    await doc.save();

    await inngest
      .send(
        agentCaptchaResolvedEvent.create({
          applicationId: doc._id.toString(),
          userId,
          runId,
        }),
      )
      .catch(() => undefined);

    return {
      status: 200,
      data: sanitizeJobApplicationDto(
        JSON.parse(JSON.stringify(doc)) as JobApplicationDto,
      ),
    };
  }

  const verifyResult = await verifyOrCompleteLiveSubmission(sessionId);
  if (verifyResult.status === "still_captcha") {
    return { status: 409, error: verifyResult.reason };
  }

  const finalized = await finalizeAgentSubmission({
    applicationId: doc._id.toString(),
    userId,
    runId,
    result:
      verifyResult.status === "submitted"
        ? {
            status: "submitted",
            confirmationText: verifyResult.confirmationText,
          }
        : {
            status: "failed",
            reason: verifyResult.reason,
          },
  });

  await inngest
    .send(
      agentCaptchaResolvedEvent.create({
        applicationId: doc._id.toString(),
        userId,
        runId,
      }),
    )
    .catch(() => undefined);

  return {
    status: 200,
    data: finalized as JobApplicationDto,
  };
}
