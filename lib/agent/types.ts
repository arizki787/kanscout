import type {
  AgentFieldOption,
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

export interface SubmissionResult {
  status: "submitted" | "blocked" | "failed";
  confirmationText?: string;
  reason?: string;
}
