import type {
  AgentFieldOption,
  AgentFieldSection,
  AgentFieldType,
} from "@/lib/models/models.types";

export type SupportedAgentJobSource =
  | "greenhouse"
  | "lever"
  | "workable"
  | "wellfound";

export interface InspectedFormField {
  id: string;
  name: string;
  label: string;
  type: AgentFieldType;
  required: boolean;
  section?: AgentFieldSection;
  options?: AgentFieldOption[];
}

export interface InspectedJobForm {
  source: SupportedAgentJobSource;
  applyUrl: string;
  jobDescription: string | null;
  canAutoSubmit: boolean;
  blockReason?: string;
  fields: InspectedFormField[];
}

export interface SubmissionStepEvent {
  key: string;
  label: string;
  detail?: string;
  status: "running" | "done" | "warning" | "error";
}

export type SubmissionResult =
  | {
      status: "submitted";
      confirmationText?: string;
    }
  | {
      status: "awaiting_captcha";
      sessionId: string;
      liveViewUrl: string;
      expiresAt: string | Date;
      reason: string;
    }
  | {
      status: "busy";
      reason: string;
    }
  | {
      status: "blocked" | "failed";
      reason?: string;
    };
