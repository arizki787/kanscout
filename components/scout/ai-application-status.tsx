"use client";

import { useAgentStatus } from "@/components/scout/agent-status-context";
import type { AgentRunStatus } from "@/lib/models/models.types";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronRight,
  Clock,
  LoaderCircle,
  XCircle,
} from "lucide-react";

const ACTIVE_STATUSES = new Set<AgentRunStatus>([
  "queued",
  "inspecting",
  "reasoning",
  "submitting",
  "awaiting_captcha",
]);

export function getAgentStatusMeta(status: AgentRunStatus): {
  label: string;
  pillClass: string;
  spinning?: boolean;
} {
  switch (status) {
    case "queued":
      return {
        label: "Queued",
        pillClass: "bg-muted text-muted-foreground",
        spinning: true,
      };
    case "inspecting":
      return {
        label: "Inspecting…",
        pillClass: "bg-primary/10 text-primary",
        spinning: true,
      };
    case "reasoning":
      return {
        label: "Reasoning…",
        pillClass: "bg-primary/10 text-primary",
        spinning: true,
      };
    case "ready_for_review":
      return {
        label: "Review Ready",
        pillClass: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
      };
    case "submitting":
      return {
        label: "Submitting…",
        pillClass: "bg-primary/10 text-primary",
        spinning: true,
      };
    case "awaiting_captcha":
      return {
        label: "Verify CAPTCHA",
        pillClass: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
      };
    case "applied":
      return {
        label: "Applied",
        pillClass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
      };
    case "blocked":
      return {
        label: "Blocked",
        pillClass: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
      };
    case "failed":
      return {
        label: "Failed",
        pillClass: "bg-destructive/15 text-destructive",
      };
  }
}

export default function AIApplicationStatus() {
  const { applications, openReview } = useAgentStatus();

  const activeCount = applications.filter(
    (app) => app.agent && ACTIVE_STATUSES.has(app.agent.status),
  ).length;
  const reviewCount = applications.filter(
    (app) => app.agent?.status === "ready_for_review",
  ).length;
  const appliedCount = applications.filter(
    (app) => app.agent?.status === "applied",
  ).length;

  return (
    <section className="min-w-0 rounded-xl border bg-card p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex items-center gap-3">
        <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
          <Bot className="size-5" />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">AI Application Status</h2>
          <p className="text-xs text-muted-foreground">
            Track your agent&apos;s progress
          </p>
        </div>
      </div>

      {applications.length > 0 && (
        <div className="mb-3 grid grid-cols-3 gap-1.5 rounded-lg border bg-muted/40 p-2 text-center">
          <div>
            <div className="text-xs font-semibold tabular-nums">
              {activeCount}
            </div>
            <div className="text-[10px] text-muted-foreground">Active</div>
          </div>
          <div>
            <div className="text-xs font-semibold tabular-nums text-amber-600 dark:text-amber-400">
              {reviewCount}
            </div>
            <div className="text-[10px] text-muted-foreground">Review</div>
          </div>
          <div>
            <div className="text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {appliedCount}
            </div>
            <div className="text-[10px] text-muted-foreground">Applied</div>
          </div>
        </div>
      )}

      {applications.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">
          Click <strong>Apply → Apply with AI agent</strong> on any job listing
          to watch the agent prepare answers and review before submitting.
        </p>
      ) : (
        <ul className="max-h-64 space-y-2 overflow-y-auto pr-0.5">
          {applications.map((app) => {
            if (!app.agent) return null;
            const meta = getAgentStatusMeta(app.agent.status);
            return (
              <li key={app._id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => openReview(app._id)}
                  className="flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border bg-background px-2.5 py-2 text-left transition-colors hover:bg-muted/60"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-foreground">
                      {app.position}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {app.company}
                    </p>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.pillClass}`}
                  >
                    {meta.spinning ? (
                      <LoaderCircle className="size-2.5 animate-spin" />
                    ) : app.agent.status === "applied" ? (
                      <CheckCircle2 className="size-2.5" />
                    ) : app.agent.status === "blocked" ||
                      app.agent.status === "awaiting_captcha" ? (
                      <AlertTriangle className="size-2.5" />
                    ) : app.agent.status === "failed" ? (
                      <XCircle className="size-2.5" />
                    ) : (
                      <Clock className="size-2.5" />
                    )}
                    {meta.label}
                  </span>
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
