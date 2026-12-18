"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  useAgentStatus,
  type ReviewedFieldInput,
} from "@/components/scout/agent-status-context";
import { getAgentStatusMeta } from "@/components/scout/ai-application-status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { isFieldAnswerPresent } from "@/lib/agent/profile-prerequisites";
import type {
  AgentApplicationRun,
  AgentFormField,
  JobApplication,
} from "@/lib/models/models.types";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";

const DECLINE_OPTION_PATTERN =
  /decline|prefer not|do not wish|don't wish|not wish|choose not/i;

function formatFileSize(bytes: number | null): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function formatCountdown(expiresAt: string | Date | undefined, nowMs: number): string | null {
  if (!expiresAt) return null;
  const targetMs = new Date(expiresAt).getTime();
  if (Number.isNaN(targetMs)) return null;
  const remainingSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

const SOURCE_BADGES: Record<
  AgentFormField["source"],
  { label: string; className: string }
> = {
  profile: {
    label: "From Profile",
    className: "bg-primary/10 text-primary",
  },
  inferred: {
    label: "AI Inferred",
    className: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  },
  user: {
    label: "Edited",
    className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  missing: {
    label: "Needs Input",
    className: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
};

interface AgentApplyDialogInnerProps {
  application: JobApplication;
  agent: AgentApplicationRun;
}

function AgentApplyDialogInner({
  application,
  agent,
}: AgentApplyDialogInnerProps) {
  const {
    closeReview,
    hasResumePdf,
    resumeFileName,
    resumeFileSize,
    submittingId,
    resolvingCaptchaId,
    submitReviewedApplication,
    resolveCaptchaSession,
  } = useAgentStatus();

  const [draftAnswers, setDraftAnswers] = useState<
    Record<string, AgentFormField["answer"]>
  >(() => {
    const initial: Record<string, AgentFormField["answer"]> = {};
    for (const field of agent.fields) {
      initial[field.id] = field.answer;
    }
    return initial;
  });
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isAwaitingCaptcha =
    agent.status === "awaiting_captcha" && Boolean(agent.liveViewUrl);

  useEffect(() => {
    if (!isAwaitingCaptcha) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [isAwaitingCaptcha]);

  const countdown = useMemo(
    () =>
      isAwaitingCaptcha
        ? formatCountdown(agent.liveViewExpiresAt, nowMs)
        : null,
    [isAwaitingCaptcha, agent.liveViewExpiresAt, nowMs],
  );

  const agentFields = agent.fields;
  const mergedPreviewFields = useMemo(
    () =>
      agentFields
        .filter((field) => field.name !== "resume_text")
        .map((field) => ({
          ...field,
          originalAnswer: field.answer,
          answer:
            field.id in draftAnswers ? draftAnswers[field.id] : field.answer,
        })),
    [agentFields, draftAnswers],
  );

  const applicationFields = useMemo(
    () =>
      mergedPreviewFields.filter(
        (field) =>
          field.section !== "compliance" && field.section !== "demographic",
      ),
    [mergedPreviewFields],
  );

  const selfIdFields = useMemo(
    () =>
      mergedPreviewFields.filter(
        (field) =>
          field.section === "compliance" || field.section === "demographic",
      ),
    [mergedPreviewFields],
  );

  const missingRequiredLabels = useMemo(
    () =>
      mergedPreviewFields
        .filter((field) => field.required && !isFieldAnswerPresent(field))
        .map((field) => field.label),
    [mergedPreviewFields],
  );

  const statusMeta = getAgentStatusMeta(agent.status);
  const isPreparing =
    agent.status === "queued" ||
    agent.status === "inspecting" ||
    agent.status === "reasoning";
  const isSubmitting =
    agent.status === "submitting" || submittingId === application._id;
  const isResolvingCaptcha = resolvingCaptchaId === application._id;
  const canEditFields =
    agent.status === "ready_for_review" ||
    agent.status === "failed" ||
    agent.status === "blocked";
  const canSubmit =
    (agent.status === "ready_for_review" || agent.status === "failed") &&
    agent.canAutoSubmit &&
    hasResumePdf &&
    missingRequiredLabels.length === 0 &&
    !isSubmitting;
  const formattedSize = formatFileSize(resumeFileSize);

  function setAnswer(fieldId: string, answer: AgentFormField["answer"]) {
    setDraftAnswers((current) => ({ ...current, [fieldId]: answer }));
  }

  function handleDeclineAllSelfId() {
    setDraftAnswers((current) => {
      const next = { ...current };
      for (const field of selfIdFields) {
        if (isFieldAnswerPresent(field)) continue;
        const declineOpt = field.options?.find((opt) =>
          DECLINE_OPTION_PATTERN.test(opt.label),
        );
        if (!declineOpt) continue;
        next[field.id] =
          field.type === "multiselect" ? [declineOpt.value] : declineOpt.value;
      }
      return next;
    });
  }

  async function handleApproveAndSubmit() {
    setSubmitError(null);

    const payload: ReviewedFieldInput[] = mergedPreviewFields.map((field) => ({
      id: field.id,
      answer: field.answer,
    }));

    const result = await submitReviewedApplication(application._id, payload);
    if (!result.ok) {
      setSubmitError(result.error ?? "Unable to submit application.");
    }
  }

  async function handleCaptchaAction(action: "complete" | "cancel") {
    setSubmitError(null);
    const result = await resolveCaptchaSession(application._id, action);
    if (!result.ok) {
      setSubmitError(
        result.error ?? "Unable to verify live CAPTCHA submission.",
      );
    }
  }

  function renderFieldCard(field: (typeof mergedPreviewFields)[number]) {
    const answer = field.answer;
    const missing = field.required && !isFieldAnswerPresent(field);
    const isEdited =
      JSON.stringify(answer) !== JSON.stringify(field.originalAnswer);
    const badge = missing
      ? SOURCE_BADGES.missing
      : isEdited
        ? SOURCE_BADGES.user
        : SOURCE_BADGES[field.source];

    return (
      <div
        key={field.id}
        className={`space-y-1.5 rounded-lg border p-3 ${
          missing ? "border-amber-500/50 bg-amber-500/5" : "bg-background"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <Label
            htmlFor={`agent-field-${field.id}`}
            className="text-xs font-medium leading-snug"
          >
            <span>
              {field.label}
              {field.required && (
                <span className="ml-0.5 text-destructive">*</span>
              )}
            </span>
          </Label>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
          >
            {badge.label}
          </span>
        </div>

        {field.type === "textarea" ? (
          <Textarea
            id={`agent-field-${field.id}`}
            value={typeof answer === "string" ? answer : ""}
            disabled={!canEditFields}
            onChange={(e) => setAnswer(field.id, e.target.value)}
            placeholder="Enter your answer..."
            className="min-h-20 text-xs"
          />
        ) : field.type === "select" ? (
          <select
            id={`agent-field-${field.id}`}
            value={typeof answer === "string" ? answer : ""}
            disabled={!canEditFields}
            onChange={(e) =>
              setAnswer(field.id, e.target.value ? e.target.value : null)
            }
            className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none focus-visible:border-ring"
          >
            <option value="">Select an option…</option>
            {(field.options ?? []).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : field.type === "boolean" ? (
          <select
            id={`agent-field-${field.id}`}
            value={
              answer === true ? "true" : answer === false ? "false" : ""
            }
            disabled={!canEditFields}
            onChange={(e) => {
              const v = e.target.value;
              setAnswer(
                field.id,
                v === "true" ? true : v === "false" ? false : null,
              );
            }}
            className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none focus-visible:border-ring"
          >
            <option value="">Select Yes or No…</option>
            <option value="true">Yes</option>
            <option value="false">No</option>
          </select>
        ) : field.type === "multiselect" ? (
          <div className="space-y-1.5 pt-1">
            {(field.options ?? []).map((opt) => {
              const selected =
                Array.isArray(answer) && answer.includes(opt.value);
              return (
                <label
                  key={opt.value}
                  className="flex items-center gap-2 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={selected}
                    disabled={!canEditFields}
                    onChange={(e) => {
                      const current = Array.isArray(answer) ? answer : [];
                      const next = e.target.checked
                        ? [...current, opt.value]
                        : current.filter((v) => v !== opt.value);
                      setAnswer(field.id, next.length > 0 ? next : null);
                    }}
                  />
                  <span>{opt.label}</span>
                </label>
              );
            })}
          </div>
        ) : (
          <Input
            id={`agent-field-${field.id}`}
            type={
              field.type === "email"
                ? "email"
                : field.type === "tel"
                  ? "tel"
                  : field.type === "url"
                    ? "url"
                    : "text"
            }
            value={typeof answer === "string" ? answer : ""}
            disabled={!canEditFields}
            onChange={(e) =>
              setAnswer(field.id, e.target.value ? e.target.value : null)
            }
            placeholder={`Enter ${field.label.toLowerCase()}...`}
            className="h-9 text-xs"
          />
        )}

        {field.rationale && (
          <p className="text-[11px] text-muted-foreground">{field.rationale}</p>
        )}
      </div>
    );
  }

  return (
    <DialogContent
      className={`flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 ${
        isAwaitingCaptcha ? "sm:max-w-4xl" : "sm:max-w-xl"
      }`}
    >
      <DialogHeader className="border-b px-5 py-4 pr-10">
        <div className="flex flex-wrap items-center gap-2">
          <DialogTitle className="text-base">{application.position}</DialogTitle>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusMeta.pillClass}`}
          >
            {statusMeta.spinning && (
              <LoaderCircle className="size-3 animate-spin" />
            )}
            {statusMeta.label}
          </span>
        </div>
        <DialogDescription>
          {application.company}
          {application.location ? ` · ${application.location}` : ""}
        </DialogDescription>
      </DialogHeader>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Bot className="size-3.5 text-primary" />
              Agent Activity
            </h3>
            {agent.providerUsed && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                <Sparkles className="size-3 text-primary" />
                {agent.providerUsed === "gemini" ? "Gemini" : "Agnes AI"}
              </span>
            )}
          </div>

          <ol className="space-y-2 rounded-lg border bg-muted/30 p-3">
            {agent.steps.map((step) => (
              <li key={step.key} className="flex items-start gap-2.5 text-xs">
                {step.status === "running" ? (
                  <LoaderCircle className="mt-0.5 size-3.5 shrink-0 animate-spin text-primary" />
                ) : step.status === "done" ? (
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : step.status === "warning" ? (
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                ) : (
                  <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">{step.label}</p>
                  {step.detail && (
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {step.detail}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>

          {agent.fitSummary && (
            <p className="rounded-lg border bg-primary/5 px-3 py-2 text-xs leading-relaxed text-foreground">
              {agent.fitSummary}
            </p>
          )}
        </section>

        {isAwaitingCaptcha && agent.liveViewUrl && (
          <section className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                <ShieldCheck className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  Complete CAPTCHA in the pre-filled live browser, then click
                  Submit
                </span>
              </div>
              <div className="flex items-center gap-2">
                {countdown && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground ring-1 ring-border">
                    <Clock className="size-3" />
                    {countdown}
                  </span>
                )}
                <a
                  href={agent.liveViewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-muted"
                >
                  Open in New Tab
                  <ExternalLink className="size-3" />
                </a>
              </div>
            </div>
            <iframe
              src={agent.liveViewUrl}
              title="Live browser CAPTCHA verification"
              className="h-[440px] w-full rounded-lg border bg-background"
              allow="clipboard-read; clipboard-write"
            />
            <p className="text-[11px] text-muted-foreground">
              Your answers and Resume PDF are already attached. Solve the
              verification check, click Submit inside the browser above, and
              then click{" "}
              <strong>I&apos;ve Solved CAPTCHA &amp; Submitted</strong> below.
            </p>
          </section>
        )}

        {agent.status === "blocked" && (
          <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
            <p className="font-medium text-amber-900 dark:text-amber-200">
              {agent.blockReason ??
                "This job requires manual action on the employer website."}
            </p>
            {application.jobUrl && (
              <a
                href={application.jobUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2"
              >
                Open application page
                <ExternalLink className="size-3" />
              </a>
            )}
          </div>
        )}

        {agent.status === "failed" && agent.error && (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <p>{agent.error}</p>
            {application.jobUrl && (
              <a
                href={application.jobUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
              >
                Open application page manually
                <ExternalLink className="size-3" />
              </a>
            )}
          </div>
        )}

        {agent.status === "applied" && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs">
            <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="size-4 shrink-0" />
              <span>
                Application submitted and moved to your{" "}
                <strong>Applied</strong> column.
              </span>
            </div>
            <Link
              href="/dashboard"
              className="shrink-0 font-semibold text-primary underline underline-offset-2"
            >
              View Kanban
            </Link>
          </div>
        )}

        {!isAwaitingCaptcha && mergedPreviewFields.length > 0 && (
          <section className="space-y-4 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Application Fields Review
              </h3>
            </div>

            {/* Dedicated Resume/CV File Attachment Preview Card */}
            <div
              className={`space-y-2 rounded-lg border p-3 ${
                hasResumePdf
                  ? "bg-background"
                  : "border-amber-500/50 bg-amber-500/5"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-medium leading-snug">
                  Resume/CV<span className="ml-0.5 text-destructive">*</span>
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    hasResumePdf
                      ? SOURCE_BADGES.profile.className
                      : SOURCE_BADGES.missing.className
                  }`}
                >
                  {hasResumePdf ? "PDF Attachment" : "Needs Upload"}
                </span>
              </div>

              {hasResumePdf ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <FileText className="size-4 shrink-0 text-primary" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-foreground">
                        {resumeFileName ?? "resume.pdf"}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {formattedSize
                          ? `${formattedSize} · Attached as PDF`
                          : "Attached as PDF"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href="/api/profile/resume"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      Preview PDF
                      <ExternalLink className="size-3" />
                    </a>
                    <Link
                      href="/profile"
                      className="text-[11px] font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
                    >
                      Change
                    </Link>
                  </div>
                </div>
              ) : (
                <Link
                  href="/profile"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 underline underline-offset-2 dark:text-amber-300"
                >
                  <AlertTriangle className="size-3.5" />
                  Upload your Resume PDF in Profile to submit
                </Link>
              )}
            </div>

            <div className="space-y-3">
              {applicationFields.map(renderFieldCard)}
            </div>

            {selfIdFields.length > 0 && (
              <div className="space-y-3 border-t pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Voluntary Self-Identification &amp; Demographic Survey
                    </h4>
                    <p className="text-[11px] text-muted-foreground">
                      Never guessed by AI — select your preferences or decline.
                    </p>
                  </div>
                  {canEditFields && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDeclineAllSelfId}
                      className="h-7 text-[11px]"
                    >
                      Decline / Prefer not to say (unanswered)
                    </Button>
                  )}
                </div>
                <div className="space-y-3">
                  {selfIdFields.map(renderFieldCard)}
                </div>
              </div>
            )}
          </section>
        )}

        {submitError && (
          <p role="alert" className="text-xs text-destructive">
            {submitError}
          </p>
        )}
      </div>

      <DialogFooter className="border-t bg-muted/20 px-5 py-3 sm:justify-between">
        <div className="text-[11px] text-muted-foreground">
          {isPreparing
            ? "Preparing in background — you can close this dialog anytime."
            : agent.status === "ready_for_review" &&
                missingRequiredLabels.length > 0
              ? `Fill ${missingRequiredLabels.length} required field(s) to enable submission.`
              : agent.status === "ready_for_review" && !hasResumePdf
                ? "Upload your Resume PDF in Profile to submit."
                : null}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {isAwaitingCaptcha ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={isResolvingCaptcha}
                onClick={() => void handleCaptchaAction("cancel")}
              >
                Cancel Session
              </Button>
              <Button
                type="button"
                disabled={isResolvingCaptcha}
                onClick={() => void handleCaptchaAction("complete")}
              >
                {isResolvingCaptcha ? (
                  <>
                    <LoaderCircle className="animate-spin" />
                    Verifying…
                  </>
                ) : (
                  <>
                    I&apos;ve Solved CAPTCHA &amp; Submitted
                    <CheckCircle2 />
                  </>
                )}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={closeReview}>
                Close
              </Button>
              {(agent.status === "ready_for_review" ||
                agent.status === "failed" ||
                isSubmitting) &&
                agent.canAutoSubmit && (
                  <Button
                    type="button"
                    disabled={!canSubmit}
                    onClick={() => void handleApproveAndSubmit()}
                  >
                    {isSubmitting ? (
                      <>
                        <LoaderCircle className="animate-spin" />
                        Submitting…
                      </>
                    ) : (
                      <>
                        Approve &amp; Submit Application
                        <Sparkles />
                      </>
                    )}
                  </Button>
                )}
            </>
          )}
        </div>
      </DialogFooter>
    </DialogContent>
  );
}

export default function AgentApplyDialog() {
  const { activeReviewApplication, closeReview } = useAgentStatus();
  const agent = activeReviewApplication?.agent;

  if (!activeReviewApplication || !agent) {
    return null;
  }

  const key = `${activeReviewApplication._id}:${agent.runId}:${agent.fields.length}`;

  return (
    <Dialog
      open={true}
      onOpenChange={(open) => {
        if (!open) closeReview();
      }}
    >
      <AgentApplyDialogInner
        key={key}
        application={activeReviewApplication}
        agent={agent}
      />
    </Dialog>
  );
}
