import { NonRetriableError } from "inngest";
import { inspectJobForm } from "@/lib/agent/inspect-form";
import {
  finalizeAgentSubmission,
  markAgentRunFailed,
  updateAgentRunState,
} from "@/lib/agent/run-helpers";
import {
  deleteKernelBrowserSafe,
  submitJobFormWithKernel,
  verifyOrCompleteLiveSubmission,
} from "@/lib/agent/submit-form";
import { prepareAgentAnswers } from "@/lib/ai/agent-apply";
import connectDB from "@/lib/db";
import {
  agentCaptchaResolvedEvent,
  agentPrepareEvent,
  agentSubmitEvent,
  inngest,
} from "@/lib/inngest/client";
import { JobApplication, Profile } from "@/lib/models";
import { downloadResumeFromStorage } from "@/lib/supabase/storage";

export const agentPrepareApplication = inngest.createFunction(
  {
    id: "agent-apply-prepare",
    name: "Agentic Apply: Prepare Application",
    triggers: [{ event: agentPrepareEvent }],
    concurrency: { key: "event.data.userId", limit: 2 },
    retries: 2,
    onFailure: async ({ event, error }) => {
      const { applicationId, userId, runId } = event.data.event.data;
      await markAgentRunFailed({
        applicationId,
        userId,
        runId,
        message: error.message || "Agent preparation failed unexpectedly.",
      });
    },
  },
  async ({ event, step }) => {
    const { applicationId, userId, runId } = event.data;

    const inspected = await step.run("inspect-ats-form", async () => {
      await connectDB();
      const doc = await JobApplication.findOne({ _id: applicationId, userId });
      if (!doc || !doc.jobUrl) {
        throw new NonRetriableError("Job application or URL not found.");
      }

      await updateAgentRunState({
        applicationId,
        userId,
        runId,
        status: "inspecting",
        step: {
          key: "inspect_form",
          label: "Inspecting job posting & application form",
          status: "running",
        },
      });

      const form = await inspectJobForm(doc.jobUrl);

      await updateAgentRunState({
        applicationId,
        userId,
        runId,
        canAutoSubmit: form.canAutoSubmit,
        blockReason: form.blockReason,
        description: form.jobDescription,
        step: {
          key: "inspect_form",
          label: `Inspected ${form.source} form (${form.fields.length} fields)`,
          detail: form.canAutoSubmit
            ? `${form.fields.filter((f) => f.required).length} required fields found`
            : form.blockReason,
          status: form.canAutoSubmit ? "done" : "warning",
        },
      });

      return {
        form,
        title: doc.position as string,
        company: doc.company as string,
        location: (doc.location as string | undefined) ?? undefined,
        existingDescription:
          (doc.description as string | undefined) ?? undefined,
      };
    });

    const reasoned = await step.run("reason-answers", async () => {
      await connectDB();
      const profile = await Profile.findOne({ userId }).lean();
      if (!profile) {
        throw new NonRetriableError("Candidate profile not found.");
      }

      await updateAgentRunState({
        applicationId,
        userId,
        runId,
        status: "reasoning",
        step: {
          key: "reason_answers",
          label: "Mapping your profile to form questions",
          status: "running",
        },
      });

      const result = await prepareAgentAnswers({
        profile: profile as Parameters<typeof prepareAgentAnswers>[0]["profile"],
        job: {
          title: inspected.title,
          company: inspected.company,
          location: inspected.location,
          url: inspected.form.applyUrl,
          description:
            inspected.form.jobDescription ?? inspected.existingDescription,
        },
        fields: inspected.form.fields,
      });

      const missingRequired = result.fields.filter(
        (field) => field.required && field.answer === null,
      ).length;

      const nextStatus = inspected.form.canAutoSubmit
        ? "ready_for_review"
        : "blocked";

      await updateAgentRunState({
        applicationId,
        userId,
        runId,
        status: nextStatus,
        providerUsed: result.providerUsed,
        fitSummary: result.fitSummary,
        fields: result.fields,
        canAutoSubmit: inspected.form.canAutoSubmit,
        blockReason: inspected.form.blockReason,
        step: {
          key: "reason_answers",
          label: `Prepared answers via ${result.providerUsed === "gemini" ? "Gemini" : "Agnes AI"}`,
          detail:
            missingRequired > 0
              ? `${missingRequired} required question(s) need your input`
              : "All required fields filled from your profile",
          status: missingRequired > 0 ? "warning" : "done",
        },
      });

      await updateAgentRunState({
        applicationId,
        userId,
        runId,
        step: inspected.form.canAutoSubmit
          ? {
              key: "ready_for_review",
              label: "Ready for your review & approval",
              status: "done",
            }
          : {
              key: "blocked",
              label: "Auto-submit unavailable for this posting",
              detail: inspected.form.blockReason,
              status: "warning",
            },
      });

      return {
        status: nextStatus,
        providerUsed: result.providerUsed,
        fieldCount: result.fields.length,
      };
    });

    return reasoned;
  },
);

export const agentSubmitApplication = inngest.createFunction(
  {
    id: "agent-apply-submit",
    name: "Agentic Apply: Submit via Kernel Browser",
    triggers: [{ event: agentSubmitEvent }],
    concurrency: { key: "event.data.userId", limit: 1 },
    retries: 1,
    onFailure: async ({ event, error }) => {
      const { applicationId, userId, runId } = event.data.event.data;
      await connectDB();
      const doc = await JobApplication.findOne({ _id: applicationId, userId })
        .select("agent.kernelSessionId agent.runId")
        .lean();
      const sessionId = (
        doc as { agent?: { kernelSessionId?: string; runId?: string } } | null
      )?.agent?.kernelSessionId;
      if (sessionId) {
        await deleteKernelBrowserSafe(sessionId);
      }
      await markAgentRunFailed({
        applicationId,
        userId,
        runId,
        message: error.message || "Submission failed unexpectedly.",
      });
    },
  },
  async ({ event, step }) => {
    const { applicationId, userId, runId } = event.data;

    const submissionResult = await step.run(
      "kernel-browser-submit",
      async () => {
        await connectDB();
        const [doc, profile] = await Promise.all([
          JobApplication.findOne({ _id: applicationId, userId }),
          Profile.findOne({ userId }).select("resume").lean(),
        ]);

        if (!doc?.agent || doc.agent.runId !== runId || !doc.jobUrl) {
          throw new NonRetriableError("Active agent run not found.");
        }

        const typedProfile = profile as {
          resume?: { storagePath?: string; fileName?: string };
        } | null;

        if (!typedProfile?.resume?.storagePath) {
          throw new NonRetriableError(
            "An uploaded Resume PDF is required to submit.",
          );
        }

        const resumeBuffer = await downloadResumeFromStorage(
          typedProfile.resume.storagePath,
        );
        const resumeFileName = typedProfile.resume.fileName || "resume.pdf";

        const inspected = await inspectJobForm(doc.jobUrl);
        if (!inspected.canAutoSubmit) {
          return {
            status: "blocked" as const,
            reason:
              inspected.blockReason ??
              "This form cannot be automatically submitted.",
          };
        }

        return submitJobFormWithKernel({
          applyUrl: inspected.applyUrl,
          fields: doc.agent.fields,
          resumeBuffer,
          resumeFileName,
          onStep: async (subStep) => {
            await updateAgentRunState({
              applicationId,
              userId,
              runId,
              step: subStep,
            });
          },
        });
      },
    );

    await step.run("finalize-application", async () => {
      await finalizeAgentSubmission({
        applicationId,
        userId,
        runId,
        result: submissionResult,
      });
    });

    if (submissionResult.status === "awaiting_captcha") {
      await step.waitForEvent("wait-for-captcha-resolution", {
        event: agentCaptchaResolvedEvent,
        timeout: "5m",
        if: "async.data.runId == event.data.runId",
      });

      await step.run("cleanup-captcha-session", async () => {
        await connectDB();
        const doc = await JobApplication.findOne({ _id: applicationId, userId });
        if (!doc?.agent || doc.agent.runId !== runId) {
          return;
        }
        if (doc.agent.status !== "awaiting_captcha") {
          return;
        }

        const sessionId = doc.agent.kernelSessionId as string | undefined;
        if (sessionId) {
          const check = await verifyOrCompleteLiveSubmission(sessionId);
          if (check.status === "submitted") {
            await finalizeAgentSubmission({
              applicationId,
              userId,
              runId,
              result: {
                status: "submitted",
                confirmationText: check.confirmationText,
              },
            });
            return;
          }
          await deleteKernelBrowserSafe(sessionId);
        }

        await finalizeAgentSubmission({
          applicationId,
          userId,
          runId,
          result: {
            status: "failed",
            reason:
              "Live verification window expired after 5 minutes. Click Approve & Submit to try again.",
          },
        });
      });
    }

    return submissionResult;
  },
);
