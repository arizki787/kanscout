"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type {
  AgentRunStatus,
  JobApplication,
} from "@/lib/models/models.types";
import type { ScoutedJob } from "@/lib/scout/jobs";

export interface ReviewedFieldInput {
  id: string;
  answer: string | string[] | boolean | null;
}

export interface StartAgentApplyResult {
  ok: boolean;
  application?: JobApplication;
  error?: string;
  missing?: string[];
}

export interface SubmitAgentApplyResult {
  ok: boolean;
  application?: JobApplication;
  error?: string;
}

interface AgentStatusContextValue {
  applications: JobApplication[];
  hasResumePdf: boolean;
  resumeFileName: string | null;
  resumeFileSize: number | null;
  activeReviewId: string | null;
  activeReviewApplication: JobApplication | null;
  startingUrl: string | null;
  submittingId: string | null;
  resolvingCaptchaId: string | null;
  openReview: (applicationId: string) => void;
  closeReview: () => void;
  refreshApplications: () => Promise<void>;
  startAgentApply: (job: ScoutedJob) => Promise<StartAgentApplyResult>;
  submitReviewedApplication: (
    applicationId: string,
    fields: ReviewedFieldInput[],
  ) => Promise<SubmitAgentApplyResult>;
  resolveCaptchaSession: (
    applicationId: string,
    action: "complete" | "cancel",
  ) => Promise<SubmitAgentApplyResult>;
  getRunByJobUrl: (url: string) => JobApplication | undefined;
}

const ACTIVE_AGENT_STATUSES = new Set<AgentRunStatus>([
  "queued",
  "inspecting",
  "reasoning",
  "submitting",
  "awaiting_captcha",
]);

const POLL_INTERVAL_MS = 2_500;

const AgentStatusContext = createContext<AgentStatusContextValue | null>(null);

interface AgentStatusProviderProps {
  initialApplications: JobApplication[];
  initialHasResumePdf: boolean;
  initialResumeFileName: string | null;
  initialResumeFileSize?: number | null;
  children: ReactNode;
}

function upsertApplication(
  list: JobApplication[],
  item: JobApplication,
): JobApplication[] {
  const index = list.findIndex((existing) => existing._id === item._id);
  if (index === -1) return [item, ...list];
  const next = [...list];
  next[index] = item;
  return next;
}

export function AgentStatusProvider({
  initialApplications,
  initialHasResumePdf,
  initialResumeFileName,
  initialResumeFileSize = null,
  children,
}: AgentStatusProviderProps) {
  const [applications, setApplications] =
    useState<JobApplication[]>(initialApplications);
  const [hasResumePdf, setHasResumePdf] = useState(initialHasResumePdf);
  const [resumeFileName, setResumeFileName] = useState<string | null>(
    initialResumeFileName,
  );
  const [resumeFileSize, setResumeFileSize] = useState<number | null>(
    initialResumeFileSize,
  );
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);
  const [startingUrl, setStartingUrl] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [resolvingCaptchaId, setResolvingCaptchaId] = useState<string | null>(
    null,
  );

  const hasActiveRuns = useMemo(
    () =>
      applications.some(
        (app) => app.agent && ACTIVE_AGENT_STATUSES.has(app.agent.status),
      ),
    [applications],
  );

  const refreshApplications = useCallback(async () => {
    try {
      const response = await fetch("/api/agent/applications", {
        cache: "no-store",
      });
      if (!response.ok) return;
      const payload = (await response.json()) as {
        applications?: JobApplication[];
        hasResumePdf?: boolean;
        resumeFileName?: string | null;
        resumeFileSize?: number | null;
      };
      if (Array.isArray(payload.applications)) {
        setApplications(payload.applications);
      }
      if (typeof payload.hasResumePdf === "boolean") {
        setHasResumePdf(payload.hasResumePdf);
      }
      if (
        payload.resumeFileName === null ||
        typeof payload.resumeFileName === "string"
      ) {
        setResumeFileName(payload.resumeFileName);
      }
      if (
        payload.resumeFileSize === null ||
        typeof payload.resumeFileSize === "number"
      ) {
        setResumeFileSize(payload.resumeFileSize);
      }
    } catch (error) {
      console.error("[Agent Status] Failed to refresh runs:", error);
    }
  }, []);

  useEffect(() => {
    if (!hasActiveRuns) return;

    const timer = window.setInterval(() => {
      void refreshApplications();
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [hasActiveRuns, refreshApplications]);

  const startAgentApply = useCallback(
    async (job: ScoutedJob): Promise<StartAgentApplyResult> => {
      setStartingUrl(job.url);
      try {
        const response = await fetch("/api/agent/applications", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: job.title,
            company: job.company,
            location: job.location,
            url: job.url,
            source: job.source,
            description: job.description,
          }),
        });

        const payload = (await response.json()) as {
          data?: JobApplication;
          error?: string;
          missing?: string[];
        };

        if (!response.ok || !payload.data) {
          return {
            ok: false,
            error:
              payload.error ?? "Unable to start AI agent for this job listing.",
            missing: payload.missing,
          };
        }

        setApplications((current) => upsertApplication(current, payload.data!));
        setActiveReviewId(payload.data._id);
        return { ok: true, application: payload.data };
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : "Network error while starting AI agent.",
        };
      } finally {
        setStartingUrl(null);
      }
    },
    [],
  );

  const submitReviewedApplication = useCallback(
    async (
      applicationId: string,
      fields: ReviewedFieldInput[],
    ): Promise<SubmitAgentApplyResult> => {
      setSubmittingId(applicationId);
      try {
        const response = await fetch(
          `/api/agent/applications/${encodeURIComponent(applicationId)}/submit`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields }),
          },
        );

        const payload = (await response.json()) as {
          data?: JobApplication;
          error?: string;
        };

        if (!response.ok || !payload.data) {
          return {
            ok: false,
            error:
              payload.error ?? "Unable to submit reviewed application.",
          };
        }

        setApplications((current) => upsertApplication(current, payload.data!));
        return { ok: true, application: payload.data };
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : "Network error while dispatching application submission.",
        };
      } finally {
        setSubmittingId(null);
      }
    },
    [],
  );

  const resolveCaptchaSession = useCallback(
    async (
      applicationId: string,
      action: "complete" | "cancel",
    ): Promise<SubmitAgentApplyResult> => {
      setResolvingCaptchaId(applicationId);
      try {
        const response = await fetch(
          `/api/agent/applications/${encodeURIComponent(applicationId)}/captcha`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action }),
          },
        );

        const payload = (await response.json()) as {
          data?: JobApplication;
          error?: string;
        };

        if (!response.ok || !payload.data) {
          return {
            ok: false,
            error:
              payload.error ?? "Unable to update CAPTCHA verification session.",
          };
        }

        setApplications((current) => upsertApplication(current, payload.data!));
        return { ok: true, application: payload.data };
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : "Network error while verifying CAPTCHA session.",
        };
      } finally {
        setResolvingCaptchaId(null);
      }
    },
    [],
  );

  const openReview = useCallback((applicationId: string) => {
    setActiveReviewId(applicationId);
  }, []);

  const closeReview = useCallback(() => {
    setActiveReviewId(null);
  }, []);

  const getRunByJobUrl = useCallback(
    (url: string) => applications.find((app) => app.jobUrl === url),
    [applications],
  );

  const activeReviewApplication = useMemo(
    () => applications.find((app) => app._id === activeReviewId) ?? null,
    [applications, activeReviewId],
  );

  const value = useMemo<AgentStatusContextValue>(
    () => ({
      applications,
      hasResumePdf,
      resumeFileName,
      resumeFileSize,
      activeReviewId,
      activeReviewApplication,
      startingUrl,
      submittingId,
      resolvingCaptchaId,
      openReview,
      closeReview,
      refreshApplications,
      startAgentApply,
      submitReviewedApplication,
      resolveCaptchaSession,
      getRunByJobUrl,
    }),
    [
      applications,
      hasResumePdf,
      resumeFileName,
      resumeFileSize,
      activeReviewId,
      activeReviewApplication,
      startingUrl,
      submittingId,
      resolvingCaptchaId,
      openReview,
      closeReview,
      refreshApplications,
      startAgentApply,
      submitReviewedApplication,
      resolveCaptchaSession,
      getRunByJobUrl,
    ],
  );

  return (
    <AgentStatusContext.Provider value={value}>
      {children}
    </AgentStatusContext.Provider>
  );
}

export function useAgentStatus() {
  const context = useContext(AgentStatusContext);
  if (!context) {
    throw new Error("useAgentStatus must be used inside AgentStatusProvider.");
  }
  return context;
}
