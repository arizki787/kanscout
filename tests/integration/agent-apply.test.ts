import { revalidatePath, revalidateTag } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockInngestSend = vi.hoisted(() => vi.fn().mockResolvedValue({ ids: ["evt_1"] }));
const mockDeleteKernelBrowserSafe = vi.hoisted(() =>
  vi.fn().mockResolvedValue(undefined),
);
const mockVerifyOrCompleteLiveSubmission = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    status: "submitted",
    confirmationText: "Confirmed by Greenhouse.",
  }),
);

vi.mock("@/lib/inngest/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/inngest/client")>();
  return {
    ...actual,
    inngest: {
      ...actual.inngest,
      send: mockInngestSend,
    },
  };
});

vi.mock("@/lib/agent/submit-form", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/agent/submit-form")>();
  return {
    ...actual,
    deleteKernelBrowserSafe: mockDeleteKernelBrowserSafe,
    verifyOrCompleteLiveSubmission: mockVerifyOrCompleteLiveSubmission,
  };
});

import {
  initiateAgentPrepare,
  initiateAgentSubmit,
  listAgentApplicationsForUser,
  resolveAgentCaptchaSession,
} from "@/lib/agent/application-service";
import { finalizeAgentSubmission } from "@/lib/agent/run-helpers";
import { JobApplication, Profile } from "@/lib/models";
import { setupTestDB } from "../helpers/db-test";

describe("Agentic Apply Integration", () => {
  setupTestDB();

  const userId = "agent_test_user_1";
  const jobInput = {
    title: "Senior Frontend Engineer",
    company: "Acme",
    location: "Remote",
    url: "https://boards.greenhouse.io/acme/jobs/12345",
    source: "greenhouse",
    description: "Build React and TypeScript experiences.",
  };

  beforeEach(() => {
    mockInngestSend.mockClear();
    mockDeleteKernelBrowserSafe.mockClear();
    mockVerifyOrCompleteLiveSubmission.mockClear();
  });

  it("rejects prepare when profile prerequisites are missing", async () => {
    const res = await initiateAgentPrepare({
      userId,
      sessionUser: { name: "", email: "" },
      job: jobInput,
    });

    expect(res.status).toBe(400);
    expect("error" in res).toBe(true);
    expect(mockInngestSend).not.toHaveBeenCalled();
  });

  it("queues a prepare run in wishlist without needing a Resume PDF yet", async () => {
    await Profile.create({
      userId,
      personalInfo: { fullName: "Ada Lovelace", email: "ada@example.com" },
      skills: ["TypeScript", "React"],
    });

    const first = await initiateAgentPrepare({
      userId,
      sessionUser: { name: "Ada Lovelace", email: "ada@example.com" },
      job: jobInput,
    });

    expect(first.status).toBe(202);
    if (!("data" in first)) return;
    expect(first.data.status).toBe("wishlist");
    expect(first.data.agent?.status).toBe("queued");
    expect(mockInngestSend).toHaveBeenCalledOnce();

    // Duplicate trigger while active returns existing run instead of re-enqueueing
    const second = await initiateAgentPrepare({
      userId,
      sessionUser: { name: "Ada Lovelace", email: "ada@example.com" },
      job: jobInput,
    });
    expect(second.status).toBe(200);
    expect("alreadyInProgress" in second && second.alreadyInProgress).toBe(true);
    expect(mockInngestSend).toHaveBeenCalledOnce();
  });

  it("requires Resume PDF and required answers on submit, then transitions to applied on confirmation", async () => {
    await Profile.create({
      userId,
      personalInfo: { fullName: "Ada Lovelace", email: "ada@example.com" },
      skills: ["TypeScript"],
    });

    const app = await JobApplication.create({
      userId,
      company: "Acme",
      position: "Senior Frontend Engineer",
      location: "Remote",
      jobUrl: jobInput.url,
      source: "greenhouse",
      status: "wishlist",
      agent: {
        runId: "run_abc_123",
        status: "ready_for_review",
        canAutoSubmit: true,
        fields: [
          {
            id: "first_name",
            name: "first_name",
            label: "First Name",
            type: "text",
            required: true,
            answer: "Ada",
            source: "profile",
          },
          {
            id: "work_auth",
            name: "work_auth",
            label: "Work Authorization",
            type: "text",
            required: true,
            answer: null,
            source: "missing",
          },
        ],
        steps: [],
        startedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    // Missing Resume PDF and missing required field
    const blockedSubmit = await initiateAgentSubmit({
      applicationId: app._id.toString(),
      userId,
      sessionUser: { name: "Ada Lovelace", email: "ada@example.com" },
      reviewedFields: [{ id: "work_auth", answer: null }],
    });
    expect(blockedSubmit.status).toBe(400);
    expect(mockInngestSend).not.toHaveBeenCalled();

    // Upload Resume PDF and supply required field
    await Profile.updateOne(
      { userId },
      {
        $set: {
          resume: {
            url: "/api/profile/resume",
            storagePath: `resumes/${userId}/cv.pdf`,
            fileName: "ada-cv.pdf",
            fileSize: 1024,
            uploadedAt: new Date(),
          },
        },
      },
    );

    const submitRes = await initiateAgentSubmit({
      applicationId: app._id.toString(),
      userId,
      sessionUser: { name: "Ada Lovelace", email: "ada@example.com" },
      reviewedFields: [{ id: "work_auth", answer: "Yes" }],
    });
    expect(submitRes.status).toBe(202);
    if (!("data" in submitRes)) return;
    expect(submitRes.data.agent?.status).toBe("submitting");
    expect(
      submitRes.data.agent?.fields.find((f) => f.id === "work_auth"),
    ).toMatchObject({ answer: "Yes", source: "user" });
    expect(mockInngestSend).toHaveBeenCalledOnce();

    // Finalize as submitted -> moves Kanban status to applied & invalidates cache
    const finalized = await finalizeAgentSubmission({
      applicationId: app._id.toString(),
      userId,
      runId: "run_abc_123",
      result: {
        status: "submitted",
        confirmationText: "Confirmed by Greenhouse.",
      },
    });
    expect(finalized?.status).toBe("applied");
    expect(finalized?.appliedDate).toBeDefined();
    expect(finalized?.tags).toContain("AI Applied");
    expect(finalized?.agent?.status).toBe("applied");
    expect(revalidateTag).toHaveBeenCalledWith(`board-${userId}`, {
      expire: 0,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");

    const list = await listAgentApplicationsForUser(userId);
    expect(list.hasResumePdf).toBe(true);
    expect(list.resumeFileName).toBe("ada-cv.pdf");
    expect(list.applications).toHaveLength(1);
  });

  it("keeps Kanban status in wishlist when submission is blocked by CAPTCHA", async () => {
    const app = await JobApplication.create({
      userId,
      company: "Acme",
      position: "Senior Frontend Engineer",
      jobUrl: jobInput.url,
      source: "greenhouse",
      status: "wishlist",
      agent: {
        runId: "run_captcha_1",
        status: "submitting",
        canAutoSubmit: true,
        fields: [],
        steps: [],
        startedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    const blocked = await finalizeAgentSubmission({
      applicationId: app._id.toString(),
      userId,
      runId: "run_captcha_1",
      result: {
        status: "blocked",
        reason: "CAPTCHA verification is required by this employer's form.",
      },
    });

    expect(blocked?.status).toBe("wishlist");
    expect(blocked?.agent?.status).toBe("blocked");
    expect(blocked?.agent?.canAutoSubmit).toBe(false);
    expect(blocked?.agent?.blockReason).toMatch(/CAPTCHA/);
  });

  it("handles awaiting_captcha Live View lifecycle, strips kernelSessionId, and enforces concurrency limit", async () => {
    await Profile.create({
      userId,
      personalInfo: { fullName: "Ada Lovelace", email: "ada@example.com" },
      skills: ["TypeScript"],
      resume: {
        url: "/api/profile/resume",
        storagePath: `resumes/${userId}/cv.pdf`,
        fileName: "ada-cv.pdf",
        fileSize: 2048,
        uploadedAt: new Date(),
      },
    });

    const app1 = await JobApplication.create({
      userId,
      company: "Affirm",
      position: "Backend Engineer",
      jobUrl: "https://job-boards.greenhouse.io/affirm/jobs/111",
      source: "greenhouse",
      status: "wishlist",
      agent: {
        runId: "run_live_1",
        status: "submitting",
        canAutoSubmit: true,
        fields: [],
        steps: [],
        startedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    const awaiting = await finalizeAgentSubmission({
      applicationId: app1._id.toString(),
      userId,
      runId: "run_live_1",
      result: {
        status: "awaiting_captcha",
        sessionId: "kernel_sess_secret_1",
        liveViewUrl: "https://live.onkernel.com/view?token=abc",
        expiresAt: new Date(Date.now() + 300_000),
        reason: "Complete CAPTCHA in live browser.",
      },
    });

    expect(awaiting?.agent?.status).toBe("awaiting_captcha");
    expect(awaiting?.agent?.liveViewUrl).toBe(
      "https://live.onkernel.com/view?token=abc",
    );
    expect(awaiting?.agent?.kernelSessionId).toBeUndefined();

    const list = await listAgentApplicationsForUser(userId);
    expect(list.resumeFileSize).toBe(2048);
    expect(list.applications[0]?.agent?.kernelSessionId).toBeUndefined();

    // Concurrency limit check (set limit to 1 while app1 is awaiting_captcha)
    const prevLimit = process.env.KERNEL_MAX_CONCURRENT_SESSIONS;
    process.env.KERNEL_MAX_CONCURRENT_SESSIONS = "1";
    try {
      const app2 = await JobApplication.create({
        userId,
        company: "Stripe",
        position: "Software Engineer",
        jobUrl: "https://boards.greenhouse.io/stripe/jobs/222",
        source: "greenhouse",
        status: "wishlist",
        agent: {
          runId: "run_busy_2",
          status: "ready_for_review",
          canAutoSubmit: true,
          fields: [],
          steps: [],
          startedAt: new Date(),
          updatedAt: new Date(),
        },
      });

      const busyRes = await initiateAgentSubmit({
        applicationId: app2._id.toString(),
        userId,
        sessionUser: { name: "Ada Lovelace", email: "ada@example.com" },
        reviewedFields: [],
      });
      expect(busyRes.status).toBe(429);
      if ("error" in busyRes) {
        expect(busyRes.error).toMatch(/busy/i);
      }
    } finally {
      if (prevLimit === undefined) {
        delete process.env.KERNEL_MAX_CONCURRENT_SESSIONS;
      } else {
        process.env.KERNEL_MAX_CONCURRENT_SESSIONS = prevLimit;
      }
    }

    // Complete CAPTCHA verification -> moves to applied & clears liveViewUrl
    const completed = await resolveAgentCaptchaSession({
      applicationId: app1._id.toString(),
      userId,
      action: "complete",
    });
    expect(completed.status).toBe(200);
    if ("data" in completed) {
      expect(completed.data.status).toBe("applied");
      expect(completed.data.agent?.status).toBe("applied");
      expect(completed.data.agent?.liveViewUrl).toBeUndefined();
      expect(completed.data.agent?.kernelSessionId).toBeUndefined();
    }
    expect(mockVerifyOrCompleteLiveSubmission).toHaveBeenCalledWith(
      "kernel_sess_secret_1",
    );
    expect(mockInngestSend).toHaveBeenCalledOnce();
  });
});
