import mongoose, { Schema, Document } from "mongoose";
import { JOB_SOURCES, type JobSource } from "../job-source";
import {
    AGENT_RUN_STATUSES,
    JOB_STATUSES,
    type AgentApplicationRun,
    type JobStatus,
} from "./models.types";

export interface IStatusHistoryEntry {
    status: JobStatus;
    enteredAt: Date;
}

export interface IJobApplication extends Document {
    company: string;
    position: string;
    location?: string;
    status: JobStatus;
    userId: string;
    order: number;
    notes?: string;
    salary?: string;
    jobUrl?: string;
    source?: JobSource;
    appliedDate?: Date;
    tags?: string[];
    description?: string;
    columnEnteredAt: Date;
    statusHistory?: IStatusHistoryEntry[];
    agent?: AgentApplicationRun;
    createdAt: Date;
    updatedAt: Date;
}

const AgentFieldOptionSchema = new Schema(
    {
        label: { type: String, required: true },
        value: { type: String, required: true },
    },
    { _id: false }
);

const AgentFormFieldSchema = new Schema(
    {
        id: { type: String, required: true },
        name: { type: String, required: true },
        label: { type: String, required: true },
        type: {
            type: String,
            enum: ["text", "email", "tel", "url", "textarea", "select", "multiselect", "boolean"],
            required: true,
        },
        required: { type: Boolean, required: true, default: false },
        section: {
            type: String,
            enum: ["application", "compliance", "demographic"],
        },
        options: { type: [AgentFieldOptionSchema], default: undefined },
        answer: { type: Schema.Types.Mixed, default: null },
        source: {
            type: String,
            enum: ["profile", "inferred", "missing", "user"],
            required: true,
            default: "missing",
        },
        rationale: { type: String },
    },
    { _id: false }
);

const AgentStepLogSchema = new Schema(
    {
        key: { type: String, required: true },
        label: { type: String, required: true },
        detail: { type: String },
        status: {
            type: String,
            enum: ["running", "done", "warning", "error"],
            required: true,
        },
        timestamp: { type: Date, required: true, default: Date.now },
    },
    { _id: false }
);

const AgentRunSchema = new Schema(
    {
        runId: { type: String, required: true },
        status: {
            type: String,
            enum: AGENT_RUN_STATUSES,
            required: true,
        },
        canAutoSubmit: { type: Boolean, required: true, default: true },
        providerUsed: { type: String, enum: ["gemini", "agnes"] },
        fitSummary: { type: String },
        blockReason: { type: String },
        error: { type: String },
        liveViewUrl: { type: String },
        liveViewExpiresAt: { type: Date },
        kernelSessionId: { type: String },
        fields: { type: [AgentFormFieldSchema], default: [] },
        steps: { type: [AgentStepLogSchema], default: [] },
        startedAt: { type: Date, required: true, default: Date.now },
        updatedAt: { type: Date, required: true, default: Date.now },
        submittedAt: { type: Date },
    },
    { _id: false }
);

const JobApplicationSchema = new Schema<IJobApplication>(
    {
        company: {
            type: String,
            required: true,
        },
        position: {
            type: String,
            required: true,
        },
        location: {
            type: String,
        },
        status: {
            type: String,
            enum: JOB_STATUSES,
            required: true,
            default: "wishlist",
            index: true,
        },
        userId: {
            type: String,
            required: true,
            index: true,
        },
        order: {
            type: Number,
            required: true,
            default: 0,
        },
        notes: {
            type: String,
        },
        salary: {
            type: String,
        },
        jobUrl: {
            type: String,
        },
        source: {
            type: String,
            enum: JOB_SOURCES,
        },
        appliedDate: {
            type: Date,
        },
        tags: [
            {
                type: String,
            },
        ],
        description: {
            type: String,
        },
        columnEnteredAt: {
            type: Date,
            default: Date.now,
        },
        statusHistory: [
            {
                _id: false,
                status: {
                    type: String,
                    enum: JOB_STATUSES,
                    required: true,
                },
                enteredAt: {
                    type: Date,
                    required: true,
                    default: Date.now,
                },
            },
        ],
        agent: {
            type: AgentRunSchema,
            default: undefined,
        },
    },
    {
        timestamps: true,
    }
);

JobApplicationSchema.index({ userId: 1, status: 1 });
JobApplicationSchema.index({ userId: 1, createdAt: -1 });
JobApplicationSchema.index({ userId: 1, "agent.updatedAt": -1 });

export default mongoose.models.JobApplication ||
    mongoose.model<IJobApplication>("JobApplication", JobApplicationSchema);
