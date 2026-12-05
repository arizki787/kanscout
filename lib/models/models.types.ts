import type { JobSource } from "../job-source";

export const JOB_STATUSES = [
    "wishlist",
    "applied",
    "interviewing",
    "offer",
    "rejected",
    "ghosted",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export const STATUS_LABELS: Record<JobStatus, string> = {
    wishlist: "Wish List",
    applied: "Applied",
    interviewing: "Interviewing",
    offer: "Offer",
    rejected: "Rejected",
    ghosted: "Ghosted",
};

export const PIPELINE_COLUMNS: Array<{ status: JobStatus; name: string }> = [
    { status: "wishlist", name: "Wish List" },
    { status: "applied", name: "Applied" },
    { status: "interviewing", name: "Interviewing" },
    { status: "offer", name: "Offer" },
    { status: "rejected", name: "Rejected" },
    { status: "ghosted", name: "Ghosted" },
];

export function isJobStatus(value: unknown): value is JobStatus {
    return typeof value === "string" && JOB_STATUSES.includes(value as JobStatus);
}

export const AGENT_RUN_STATUSES = [
    "queued",
    "inspecting",
    "reasoning",
    "ready_for_review",
    "submitting",
    "awaiting_captcha",
    "applied",
    "blocked",
    "failed",
] as const;

export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];

export function isAgentRunStatus(value: unknown): value is AgentRunStatus {
    return typeof value === "string" && AGENT_RUN_STATUSES.includes(value as AgentRunStatus);
}

export type AgentFieldType =
    | "text"
    | "email"
    | "tel"
    | "url"
    | "textarea"
    | "select"
    | "multiselect"
    | "boolean";

export type AgentFieldSource = "profile" | "inferred" | "missing" | "user";

export type AgentFieldSection = "application" | "compliance" | "demographic";

export interface AgentFieldOption {
    label: string;
    value: string;
}

export interface AgentFormField {
    id: string;
    name: string;
    label: string;
    type: AgentFieldType;
    required: boolean;
    section?: AgentFieldSection;
    options?: AgentFieldOption[];
    answer: string | string[] | boolean | null;
    source: AgentFieldSource;
    rationale?: string;
}

export type AgentStepStatus = "running" | "done" | "warning" | "error";

export interface AgentStepLog {
    key: string;
    label: string;
    detail?: string;
    status: AgentStepStatus;
    timestamp: string | Date;
}

export interface AgentApplicationRun {
    runId: string;
    status: AgentRunStatus;
    canAutoSubmit: boolean;
    providerUsed?: "gemini" | "agnes";
    fitSummary?: string;
    blockReason?: string;
    error?: string;
    liveViewUrl?: string;
    liveViewExpiresAt?: string | Date;
    kernelSessionId?: string;
    fields: AgentFormField[];
    steps: AgentStepLog[];
    startedAt: string | Date;
    updatedAt: string | Date;
    submittedAt?: string | Date;
}

export interface StatusHistoryEntry {
    status: JobStatus;
    enteredAt: string | Date;
}

export interface JobApplication {
    _id: string;
    userId: string;
    company: string;
    position: string;
    location?: string;
    status: JobStatus;
    notes?: string;
    salary?: string;
    jobUrl?: string;
    source?: JobSource;
    order?: number;
    tags?: string[];
    description?: string;
    appliedDate?: string | Date;
    createdAt?: string | Date;
    updatedAt?: string | Date;
    columnEnteredAt: Date;
    statusHistory?: StatusHistoryEntry[];
    agent?: AgentApplicationRun;
}

export interface Column {
    _id: string; // Typically the status key (e.g. "wishlist")
    status: JobStatus;
    name: string;
    order: number;
    jobApplications: JobApplication[];
}

export interface Board {
    _id: string;
    name: string;
    columns: Column[];
}
