"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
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
  ExternalLink,
  FileText,
  LoaderCircle,
  Sparkles,
  XCircle,
} from "lucide-react";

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
    submittingId,
    submitReviewedApplication,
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

  const agentFields = agent.fields;
  const mergedPreviewFields = useMemo(
    () =>
      agentFields.map((field) => ({
        ...field,
        originalAnswer: field.answer,
        answer:
          field.id in draftAnswers ? draftAnswers[field.id] : field.answer,
      })),
    [agentFields, draftAnswers],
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

  function setAnswer(fieldId: string, answer: AgentFormField["answer"]) {
    setDraftAnswers((current) => ({ ...current, [fieldId]: answer }));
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

  return (
    <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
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

        {mergedPreviewFields.length > 0 && (
          <section className="space-y-3 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Application Fields Review
              </h3>
              {hasResumePdf ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <FileText className="size-3" />
                  Resume: {resumeFileName ?? "Uploaded PDF"}
                </span>
              ) : (
                <Link
                  href="/profile"
                  className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 underline underline-offset-2 dark:text-amber-300"
                >
                  <AlertTriangle className="size-3" />
                  Upload Resume PDF in Profile to submit
                </Link>
              )}
            </div>

            <div className="space-y-3">
              {mergedPreviewFields.map((field) => {
                const answer = field.answer;
                const missing = field.required && !isFieldAnswerPresent(field);
                const isEdited =
                  JSON.stringify(answer) !==
                  JSON.stringify(field.originalAnswer);
                const badge = missing
                  ? SOURCE_BADGES.missing
                  : isEdited
                    ? SOURCE_BADGES.user
                    : SOURCE_BADGES[field.source];

                return (
                  <div
                    key={field.id}
                    className={`space-y-1.5 rounded-lg border p-3 ${
                      missing
                        ? "border-amber-500/50 bg-amber-500/5"
                        : "bg-background"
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
                          setAnswer(
                            field.id,
                            e.target.value ? e.target.value : null,
                          )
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
                          answer === true
                            ? "true"
                            : answer === false
                              ? "false"
                              : ""
                        }
                        disabled={!canEditFields}
                        onChange={(e) => {
                          const v = e.target.value;
                          setAnswer(
                            field.id,
                            v === "true"
                              ? true
                              : v === "false"
                                ? false
                                : null,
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
                            Array.isArray(answer) &&
                            answer.includes(opt.value);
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
                                  const current = Array.isArray(answer)
                                    ? answer
                                    : [];
                                  const next = e.target.checked
                                    ? [...current, opt.value]
                                    : current.filter((v) => v !== opt.value);
                                  setAnswer(
                                    field.id,
                                    next.length > 0 ? next : null,
                                  );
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
                          setAnswer(
                            field.id,
                            e.target.value ? e.target.value : null,
                          )
                        }
                        placeholder={`Enter ${field.label.toLowerCase()}...`}
                        className="h-9 text-xs"
                      />
                    )}

                    {field.rationale && (
                      <p className="text-[11px] text-muted-foreground">
                        {field.rationale}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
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
        <div className="flex items-center gap-2">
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
                    Approve & Submit Application
                    <Sparkles />
                  </>
                )}
              </Button>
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
