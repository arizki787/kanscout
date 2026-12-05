import type {
  InspectedFormField,
  InspectedJobForm,
  SupportedAgentJobSource,
} from "@/lib/agent/types";
import { htmlToPlainText } from "@/lib/html-to-text";
import { inferJobSource } from "@/lib/job-source";
import type {
  AgentFieldOption,
  AgentFieldSection,
  AgentFieldType,
} from "@/lib/models/models.types";
import {
  extractPostingDescription,
  fetchPostingDescription,
} from "@/lib/scout/jobs";

const FETCH_TIMEOUT_MS = 8_000;

const CAPTCHA_HTML_PATTERNS = [
  /g-recaptcha/i,
  /h-captcha/i,
  /cf-turnstile/i,
  /challenges\.cloudflare\.com\/turnstile/i,
  /recaptcha\/api\.js/i,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function stripHtml(value: string): string {
  return htmlToPlainText(value);
}

function cleanJobDescription(value: string): string {
  return htmlToPlainText(value, { preserveNewlines: true }).slice(0, 12_000);
}

export function detectCaptchaInHtml(html: string): boolean {
  return CAPTCHA_HTML_PATTERNS.some((pattern) => pattern.test(html));
}

export function parseAllowedScoutedUrl(rawUrl: string): {
  url: URL;
  source: SupportedAgentJobSource;
} {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Invalid job application URL.");
  }

  const source = inferJobSource(url.href);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (source !== "greenhouse" &&
      source !== "lever" &&
      source !== "workable" &&
      source !== "wellfound")
  ) {
    throw new Error("Job URL does not belong to a supported Scout provider.");
  }

  return { url, source };
}

async function fetchJsonSafe(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

async function fetchHtmlSafe(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: "text/html" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (!res.ok || !contentType.toLowerCase().includes("text/html")) {
      return null;
    }
    return await res.text();
  } catch {
    return null;
  }
}

function inferTextFieldType(name: string, label: string): AgentFieldType {
  const key = `${name} ${label}`.toLowerCase();
  if (/\bemail\b/.test(key)) return "email";
  if (/\bphone\b|\bmobile\b/.test(key)) return "tel";
  if (/\burl\b|\blinkedin\b|\bgithub\b|\bportfolio\b|\bwebsite\b/.test(key)) {
    return "url";
  }
  return "text";
}

function mapGreenhouseFieldType(
  ghType: string,
  name: string,
  label: string,
): AgentFieldType | null {
  switch (ghType) {
    case "input_file":
    case "input_hidden":
      return null;
    case "textarea":
      return "textarea";
    case "multi_value_single_select":
    case "single_select":
      return "select";
    case "multi_value_multi_select":
    case "multi_select":
      return "multiselect";
    case "boolean":
    case "yes_no":
      return "boolean";
    case "input_text":
    default:
      return inferTextFieldType(name, label);
  }
}

function extractGreenhouseOptions(
  rawOptions: unknown,
): AgentFieldOption[] | undefined {
  if (!Array.isArray(rawOptions)) return undefined;
  const options: AgentFieldOption[] = [];
  for (const item of rawOptions) {
    if (!isRecord(item)) continue;
    const label = typeof item.label === "string" ? stripHtml(item.label) : "";
    const rawVal =
      typeof item.value === "string" || typeof item.value === "number"
        ? String(item.value)
        : typeof item.id === "string" || typeof item.id === "number"
          ? String(item.id)
          : "";
    if (label && rawVal) {
      options.push({ label, value: rawVal });
    }
  }
  return options.length > 0 ? options : undefined;
}

export function parseGreenhouseTarget(
  url: URL,
): { boardToken: string; jobId: string } | null {
  const segments = url.pathname.split("/").filter(Boolean);
  const jobsIdx = segments.findIndex((segment) => segment === "jobs");
  if (jobsIdx > 0 && segments[jobsIdx + 1] && /^\d+$/.test(segments[jobsIdx + 1])) {
    return {
      boardToken: segments[jobsIdx - 1],
      jobId: segments[jobsIdx + 1],
    };
  }

  const ghJid = url.searchParams.get("gh_jid");
  if (ghJid && /^\d+$/.test(ghJid) && segments[0]) {
    return {
      boardToken: segments[0],
      jobId: ghJid,
    };
  }

  return null;
}

export function normalizeGreenhouseQuestions(
  rawQuestions: unknown,
  section: AgentFieldSection = "application",
): InspectedFormField[] {
  if (!Array.isArray(rawQuestions)) return [];

  const fields: InspectedFormField[] = [];
  const seenIds = new Set<string>();

  for (const question of rawQuestions) {
    if (!isRecord(question)) continue;
    const label =
      typeof question.label === "string" ? stripHtml(question.label) : "";
    const required = Boolean(question.required);
    const rawFields = Array.isArray(question.fields) ? question.fields : [];

    if (rawFields.length > 0) {
      const hasResumeFile = rawFields.some(
        (sf) =>
          isRecord(sf) &&
          sf.type === "input_file" &&
          typeof sf.name === "string" &&
          /resume/i.test(sf.name),
      );
      if (hasResumeFile) {
        // KanScout attaches the user's Resume PDF directly and renders a file card;
        // skip the companion `resume_text` ("Enter manually") textarea.
        continue;
      }

      const hasOptionalCoverLetterFile =
        !required &&
        rawFields.some(
          (sf) =>
            isRecord(sf) &&
            sf.type === "input_file" &&
            typeof sf.name === "string" &&
            /cover_letter/i.test(sf.name),
        );
      if (hasOptionalCoverLetterFile) {
        continue;
      }

      for (const subField of rawFields) {
        if (!isRecord(subField)) continue;
        const name = typeof subField.name === "string" ? subField.name : "";
        const rawType =
          typeof subField.type === "string" ? subField.type : "input_text";
        if (!name || seenIds.has(name)) continue;
        if (/^(?:latitude|longitude)$/i.test(name)) continue;

        const mappedType = mapGreenhouseFieldType(rawType, name, label);
        if (!mappedType) continue;

        const options =
          extractGreenhouseOptions(subField.values) ??
          extractGreenhouseOptions(subField.answer_options);

        seenIds.add(name);
        fields.push({
          id: name,
          name,
          label: label || name,
          type: mappedType,
          required,
          ...(section !== "application" ? { section } : {}),
          ...(options ? { options } : {}),
        });
      }
      continue;
    }

    // Flat question format (used by some compliance / demographic payloads)
    const rawName =
      typeof question.name === "string" && question.name.trim()
        ? question.name.trim()
        : typeof question.id === "string" || typeof question.id === "number"
          ? section === "demographic" && /^\d+$/.test(String(question.id))
            ? `demographic_${String(question.id)}`
            : String(question.id)
          : "";
    if (!rawName || seenIds.has(rawName)) continue;

    const rawType =
      typeof question.answer_type === "string"
        ? question.answer_type
        : typeof question.type === "string"
          ? question.type
          : "input_text";
    const mappedType = mapGreenhouseFieldType(rawType, rawName, label);
    if (!mappedType) continue;

    const options =
      extractGreenhouseOptions(question.answer_options) ??
      extractGreenhouseOptions(question.values);

    seenIds.add(rawName);
    fields.push({
      id: rawName,
      name: rawName,
      label: label || rawName,
      type: mappedType,
      required,
      ...(section !== "application" ? { section } : {}),
      ...(options ? { options } : {}),
    });
  }

  return fields;
}

export function normalizeGreenhouseCompliance(
  rawCompliance: unknown,
): InspectedFormField[] {
  if (!Array.isArray(rawCompliance)) return [];

  const fields: InspectedFormField[] = [];
  const seenIds = new Set<string>();

  for (const entry of rawCompliance) {
    if (!isRecord(entry)) continue;
    const batch = Array.isArray(entry.questions)
      ? normalizeGreenhouseQuestions(entry.questions, "compliance")
      : normalizeGreenhouseQuestions([entry], "compliance");

    for (const field of batch) {
      if (seenIds.has(field.id)) continue;
      seenIds.add(field.id);
      fields.push(field);
    }
  }

  return fields;
}

export function normalizeGreenhouseDemographicQuestions(
  rawDemographics: unknown,
): InspectedFormField[] {
  if (Array.isArray(rawDemographics)) {
    return normalizeGreenhouseQuestions(rawDemographics, "demographic");
  }
  if (isRecord(rawDemographics) && Array.isArray(rawDemographics.questions)) {
    return normalizeGreenhouseQuestions(rawDemographics.questions, "demographic");
  }
  return [];
}

const STANDARD_GREENHOUSE_FALLBACK_FIELDS: InspectedFormField[] = [
  { id: "first_name", name: "first_name", label: "First Name", type: "text", required: true },
  { id: "last_name", name: "last_name", label: "Last Name", type: "text", required: true },
  { id: "email", name: "email", label: "Email", type: "email", required: true },
  { id: "phone", name: "phone", label: "Phone", type: "tel", required: false },
];

async function inspectGreenhouseForm(url: URL): Promise<InspectedJobForm> {
  const target = parseGreenhouseTarget(url);
  if (target) {
    const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(target.boardToken)}/jobs/${encodeURIComponent(target.jobId)}?questions=true`;
    const payload = await fetchJsonSafe(apiUrl);
    if (isRecord(payload)) {
      const mergedRaw = [
        ...normalizeGreenhouseQuestions(payload.questions),
        ...normalizeGreenhouseQuestions(payload.location_questions),
        ...normalizeGreenhouseCompliance(payload.compliance),
        ...normalizeGreenhouseDemographicQuestions(payload.demographic_questions),
      ];
      const seenIds = new Set<string>();
      const fields = mergedRaw.filter((field) => {
        if (seenIds.has(field.id)) return false;
        seenIds.add(field.id);
        return true;
      });
      const description =
        typeof payload.content === "string"
          ? cleanJobDescription(payload.content)
          : await fetchPostingDescription(url.href);
      const applyUrl =
        typeof payload.absolute_url === "string" &&
        payload.absolute_url.startsWith("https://")
          ? payload.absolute_url
          : url.href;

      return {
        source: "greenhouse",
        applyUrl,
        jobDescription: description,
        canAutoSubmit: true,
        fields: fields.length > 0 ? fields : STANDARD_GREENHOUSE_FALLBACK_FIELDS,
      };
    }
  }

  const html = await fetchHtmlSafe(url.href);
  return {
    source: "greenhouse",
    applyUrl: url.href,
    jobDescription: html ? extractPostingDescription(html) : null,
    canAutoSubmit: true,
    fields: STANDARD_GREENHOUSE_FALLBACK_FIELDS,
  };
}

export function parseLeverTarget(
  url: URL,
): { company: string; postingId: string } | null {
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  return {
    company: segments[0],
    postingId: segments[1],
  };
}

function extractBalancedLiBlocks(html: string, startRegex: RegExp): string[] {
  const blocks: string[] = [];
  const tagRegex = /<\/?li\b[^>]*>/gi;

  for (const match of html.matchAll(startRegex)) {
    const startIdx = match.index;
    if (startIdx === undefined) continue;
    const contentStart = startIdx + match[0].length;
    tagRegex.lastIndex = contentStart;

    let depth = 1;
    let endIdx = -1;
    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = tagRegex.exec(html)) !== null) {
      if (/^<\/li/i.test(tagMatch[0])) {
        depth -= 1;
        if (depth === 0) {
          endIdx = tagMatch.index;
          break;
        }
      } else {
        depth += 1;
      }
    }

    if (endIdx !== -1) {
      blocks.push(html.slice(contentStart, endIdx));
    }
  }

  return blocks;
}

export function extractLeverCustomQuestionsFromHtml(
  html: string,
): InspectedFormField[] {
  const fields: InspectedFormField[] = [];
  const seenNames = new Set<string>();
  const blocks = extractBalancedLiBlocks(
    html,
    /<li\b[^>]*class=["'][^"']*application-question[^"']*["'][^>]*>/gi,
  );

  for (const block of blocks) {
    const labelText = stripHtml(
      block.match(/<div\b[^>]*class=["'][^"']*application-label[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ??
        "",
    )
      .replace(/[*\u2731]+$/, "")
      .trim();
    const required = /application-required|required/i.test(block);
    const nameMatch = block.match(/\bname=["'](cards\[[^\]]+\]\[[^\]]+\])["']/i);
    const name = nameMatch?.[1];
    if (!name || seenNames.has(name) || !labelText) continue;

    seenNames.add(name);

    const hasTextarea = /<textarea\b/i.test(block);
    const hasSelect = /<select\b/i.test(block);
    const hasRadio = /type=["']radio["']/i.test(block);
    const hasCheckbox = /type=["']checkbox["']/i.test(block);

    const options: AgentFieldOption[] = [];
    const seenValues = new Set<string>();
    if (hasSelect) {
      const optionMatches = block.matchAll(
        /<option\b[^>]*value=["']([^"']*)["'][^>]*>([\s\S]*?)<\/option>/gi,
      );
      for (const opt of optionMatches) {
        const val = opt[1].trim();
        const optLabel = stripHtml(opt[2]);
        if (val && optLabel && !seenValues.has(val)) {
          seenValues.add(val);
          options.push({ label: optLabel, value: val });
        }
      }
    } else if (hasRadio || hasCheckbox) {
      const inputMatches = block.matchAll(/<input\b[^>]*>/gi);
      for (const inputMatch of inputMatches) {
        const tag = inputMatch[0];
        if (!/\btype=["'](?:radio|checkbox)["']/i.test(tag)) continue;
        const valMatch = tag.match(/\bvalue=["']([^"']+)["']/i);
        const val = valMatch?.[1] ? stripHtml(valMatch[1]) : "";
        if (val && !seenValues.has(val)) {
          seenValues.add(val);
          options.push({ label: val, value: val });
        }
      }
    }

    const type: AgentFieldType = hasTextarea
      ? "textarea"
      : hasSelect || hasRadio
        ? "select"
        : hasCheckbox
          ? "multiselect"
          : inferTextFieldType(name, labelText);

    fields.push({
      id: name,
      name,
      label: labelText,
      type,
      required,
      ...(options.length > 0 ? { options } : {}),
    });
  }

  return fields;
}

const STANDARD_LEVER_FIELDS: InspectedFormField[] = [
  { id: "name", name: "name", label: "Full Name", type: "text", required: true },
  { id: "email", name: "email", label: "Email", type: "email", required: true },
  { id: "phone", name: "phone", label: "Phone", type: "tel", required: false },
  { id: "org", name: "org", label: "Current Company", type: "text", required: false },
  { id: "urls[LinkedIn]", name: "urls[LinkedIn]", label: "LinkedIn URL", type: "url", required: false },
  { id: "urls[GitHub]", name: "urls[GitHub]", label: "GitHub URL", type: "url", required: false },
  { id: "urls[Portfolio]", name: "urls[Portfolio]", label: "Portfolio URL", type: "url", required: false },
];

async function inspectLeverForm(url: URL): Promise<InspectedJobForm> {
  const target = parseLeverTarget(url);
  if (!target) {
    return {
      source: "lever",
      applyUrl: url.href,
      jobDescription: await fetchPostingDescription(url.href),
      canAutoSubmit: true,
      fields: STANDARD_LEVER_FIELDS,
    };
  }

  const applyUrl = `https://jobs.lever.co/${encodeURIComponent(target.company)}/${encodeURIComponent(target.postingId)}/apply`;
  const [postingJson, applyHtml] = await Promise.all([
    fetchJsonSafe(
      `https://api.lever.co/v0/postings/${encodeURIComponent(target.company)}/${encodeURIComponent(target.postingId)}`,
    ),
    fetchHtmlSafe(applyUrl),
  ]);

  const description =
    isRecord(postingJson) && typeof postingJson.descriptionPlain === "string"
      ? postingJson.descriptionPlain.slice(0, 12_000)
      : await fetchPostingDescription(url.href);

  const customQuestions = applyHtml
    ? extractLeverCustomQuestionsFromHtml(applyHtml)
    : [];

  return {
    source: "lever",
    applyUrl,
    jobDescription: description,
    canAutoSubmit: true,
    fields: [...STANDARD_LEVER_FIELDS, ...customQuestions],
  };
}

export function parseWorkableTarget(
  url: URL,
): { company: string; shortcode: string } | null {
  const segments = url.pathname.split("/").filter(Boolean);
  const jIdx = segments.findIndex((segment) => segment === "j");
  if (jIdx > 0 && segments[jIdx + 1]) {
    return {
      company: segments[jIdx - 1],
      shortcode: segments[jIdx + 1],
    };
  }
  return null;
}

const STANDARD_WORKABLE_FIELDS: InspectedFormField[] = [
  { id: "firstname", name: "firstname", label: "First Name", type: "text", required: true },
  { id: "lastname", name: "lastname", label: "Last Name", type: "text", required: true },
  { id: "email", name: "email", label: "Email", type: "email", required: true },
  { id: "phone", name: "phone", label: "Phone", type: "tel", required: false },
  { id: "summary", name: "summary", label: "Summary", type: "textarea", required: false },
];

function mapWorkableQuestionType(rawType: string): AgentFieldType | null {
  switch (rawType) {
    case "file":
      return null;
    case "long_text":
    case "free_text":
      return "textarea";
    case "boolean":
      return "boolean";
    case "single_choice":
    case "dropdown":
      return "select";
    case "multiple_choice":
      return "multiselect";
    default:
      return "text";
  }
}

async function inspectWorkableForm(url: URL): Promise<InspectedJobForm> {
  const target = parseWorkableTarget(url);
  if (!target) {
    return {
      source: "workable",
      applyUrl: url.href,
      jobDescription: await fetchPostingDescription(url.href),
      canAutoSubmit: true,
      fields: STANDARD_WORKABLE_FIELDS,
    };
  }

  const [jobJson, formJson, html] = await Promise.all([
    fetchJsonSafe(
      `https://apply.workable.com/api/v3/accounts/${encodeURIComponent(target.company)}/jobs/${encodeURIComponent(target.shortcode)}`,
    ),
    fetchJsonSafe(
      `https://apply.workable.com/api/v3/accounts/${encodeURIComponent(target.company)}/jobs/${encodeURIComponent(target.shortcode)}/form`,
    ),
    fetchHtmlSafe(url.href),
  ]);

  const description =
    isRecord(jobJson) && typeof jobJson.description === "string"
      ? cleanJobDescription(jobJson.description)
      : html
        ? extractPostingDescription(html)
        : null;

  const fields: InspectedFormField[] = [...STANDARD_WORKABLE_FIELDS];
  const seen = new Set(fields.map((f) => f.id));

  if (isRecord(formJson) && Array.isArray(formJson.questions)) {
    for (const q of formJson.questions) {
      if (!isRecord(q) || typeof q.id !== "string" || typeof q.body !== "string") {
        continue;
      }
      if (seen.has(q.id)) continue;
      const mappedType = mapWorkableQuestionType(
        typeof q.type === "string" ? q.type : "short_text",
      );
      if (!mappedType) continue;

      const options: AgentFieldOption[] | undefined = Array.isArray(q.choices)
        ? q.choices
            .filter(
              (c): c is { id: string; body: string } =>
                isRecord(c) &&
                typeof c.id === "string" &&
                typeof c.body === "string",
            )
            .map((c) => ({ label: c.body, value: c.id }))
        : undefined;

      seen.add(q.id);
      fields.push({
        id: q.id,
        name: q.id,
        label: stripHtml(q.body),
        type: mappedType,
        required: Boolean(q.required),
        ...(options && options.length > 0 ? { options } : {}),
      });
    }
  }

  return {
    source: "workable",
    applyUrl: `https://apply.workable.com/${encodeURIComponent(target.company)}/j/${encodeURIComponent(target.shortcode)}/apply/`,
    jobDescription: description,
    canAutoSubmit: true,
    fields,
  };
}

async function inspectWellfoundForm(url: URL): Promise<InspectedJobForm> {
  const description = await fetchPostingDescription(url.href);
  return {
    source: "wellfound",
    applyUrl: url.href,
    jobDescription: description,
    canAutoSubmit: false,
    blockReason:
      "Wellfound requires signing into your personal Wellfound account to submit applications.",
    fields: [
      {
        id: "wellfound_note",
        name: "wellfound_note",
        label: "Role Fit Note",
        type: "textarea",
        required: false,
      },
    ],
  };
}

export async function inspectJobForm(rawUrl: string): Promise<InspectedJobForm> {
  const { url, source } = parseAllowedScoutedUrl(rawUrl);

  switch (source) {
    case "greenhouse":
      return inspectGreenhouseForm(url);
    case "lever":
      return inspectLeverForm(url);
    case "workable":
      return inspectWorkableForm(url);
    case "wellfound":
      return inspectWellfoundForm(url);
  }
}
