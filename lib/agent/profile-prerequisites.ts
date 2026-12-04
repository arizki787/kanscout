import type { AgentFormField } from "@/lib/models/models.types";
import type { IProfile } from "@/lib/models/profile";

export interface SessionUserLike {
  name?: string | null;
  email?: string | null;
}

export type ProfileLike = Pick<
  Partial<IProfile>,
  "personalInfo" | "skills" | "workExperience" | "resume"
> | null;

export interface PreparePrerequisiteResult {
  valid: boolean;
  missing: string[];
}

export interface SubmitPrerequisiteResult {
  valid: boolean;
  missingProfile: string[];
  missingFields: string[];
}

export function isFieldAnswerPresent(
  field: Pick<AgentFormField, "type" | "answer">,
): boolean {
  if (field.answer === null || field.answer === undefined) return false;
  if (field.type === "boolean") return typeof field.answer === "boolean";
  if (field.type === "multiselect") {
    return Array.isArray(field.answer) && field.answer.length > 0;
  }
  return typeof field.answer === "string" && field.answer.trim().length > 0;
}

export function validateProfileForPrepare(
  profile: ProfileLike,
  sessionUser?: SessionUserLike,
): PreparePrerequisiteResult {
  const missing: string[] = [];

  const fullName =
    profile?.personalInfo?.fullName?.trim() || sessionUser?.name?.trim() || "";
  const email =
    profile?.personalInfo?.email?.trim() || sessionUser?.email?.trim() || "";
  const hasSkillsOrExperience = Boolean(
    (profile?.skills?.length ?? 0) > 0 ||
      (profile?.workExperience?.length ?? 0) > 0,
  );

  if (!fullName) missing.push("Full name");
  if (!email) missing.push("Email address");
  if (!hasSkillsOrExperience) {
    missing.push("At least one skill or work experience entry");
  }

  return {
    valid: missing.length === 0,
    missing,
  };
}

export function validateProfileForSubmit(
  profile: ProfileLike,
  sessionUser: SessionUserLike | undefined,
  fields: Array<Pick<AgentFormField, "label" | "type" | "required" | "answer">>,
): SubmitPrerequisiteResult {
  const prep = validateProfileForPrepare(profile, sessionUser);
  const missingProfile = [...prep.missing];

  if (!profile?.resume?.storagePath?.trim()) {
    missingProfile.push("Uploaded Resume PDF");
  }

  const missingFields = fields
    .filter((field) => field.required && !isFieldAnswerPresent(field))
    .map((field) => field.label);

  return {
    valid: missingProfile.length === 0 && missingFields.length === 0,
    missingProfile,
    missingFields,
  };
}
