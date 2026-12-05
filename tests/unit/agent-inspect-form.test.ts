import { afterEach, describe, expect, it, vi } from "vitest";
import {
  detectCaptchaInHtml,
  extractLeverCustomQuestionsFromHtml,
  inspectJobForm,
  normalizeGreenhouseCompliance,
  normalizeGreenhouseDemographicQuestions,
  normalizeGreenhouseQuestions,
  parseGreenhouseTarget,
} from "@/lib/agent/inspect-form";
import {
  validateProfileForPrepare,
  validateProfileForSubmit,
} from "@/lib/agent/profile-prerequisites";
import { prepareAgentAnswers } from "@/lib/ai/agent-apply";
import * as generateTextModule from "@/lib/ai/generate-text";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ATS form inspection helpers", () => {
  it("parses Greenhouse job targets from standard and gh_jid URLs", () => {
    expect(
      parseGreenhouseTarget(new URL("https://boards.greenhouse.io/stripe/jobs/554433")),
    ).toEqual({ boardToken: "stripe", jobId: "554433" });

    expect(
      parseGreenhouseTarget(new URL("https://job-boards.greenhouse.io/figma?gh_jid=998877")),
    ).toEqual({ boardToken: "figma", jobId: "998877" });
  });

  it("normalizes Greenhouse API questions and skips file upload and companion text fallbacks", () => {
    const fields = normalizeGreenhouseQuestions([
      {
        label: "Resume/CV",
        required: true,
        fields: [
          { name: "resume", type: "input_file" },
          { name: "resume_text", type: "textarea" },
        ],
      },
      {
        label: "Cover Letter",
        required: false,
        fields: [
          { name: "cover_letter", type: "input_file" },
          { name: "cover_letter_text", type: "textarea" },
        ],
      },
      {
        label: "First Name",
        required: true,
        fields: [{ name: "first_name", type: "input_text" }],
      },
      {
        label: "Are you authorized to work?",
        required: true,
        fields: [
          {
            name: "question_123",
            type: "multi_value_single_select",
            values: [
              { label: "Yes", value: 1 },
              { label: "No", value: 0 },
            ],
          },
        ],
      },
    ]);

    expect(fields).toEqual([
      {
        id: "first_name",
        name: "first_name",
        label: "First Name",
        type: "text",
        required: true,
      },
      {
        id: "question_123",
        name: "question_123",
        label: "Are you authorized to work?",
        type: "select",
        required: true,
        options: [
          { label: "Yes", value: "1" },
          { label: "No", value: "0" },
        ],
      },
    ]);
  });

  it("extracts Greenhouse compliance (EEOC/Veteran) and US demographic_questions", () => {
    const compliance = normalizeGreenhouseCompliance([
      {
        type: "eeoc",
        questions: [
          {
            label: "Veteran Status",
            required: true,
            fields: [
              {
                name: "veteran_status",
                type: "multi_value_single_select",
                values: [
                  { label: "I am not a protected veteran", value: "1" },
                  { label: "I don't wish to answer", value: "3" },
                ],
              },
            ],
          },
        ],
      },
    ]);

    expect(compliance).toEqual([
      {
        id: "veteran_status",
        name: "veteran_status",
        label: "Veteran Status",
        type: "select",
        required: true,
        section: "compliance",
        options: [
          { label: "I am not a protected veteran", value: "1" },
          { label: "I don't wish to answer", value: "3" },
        ],
      },
    ]);

    const demographics = normalizeGreenhouseDemographicQuestions({
      title: "Demographic Survey Statement (US-based roles)",
      questions: [
        {
          id: 98765,
          label: "Which best describes your gender identity?",
          answer_type: "multi_value_single_select",
          required: false,
          answer_options: [
            { id: 1111, label: "Man" },
            { id: 3333, label: "Prefer not to say" },
          ],
        },
      ],
    });

    expect(demographics).toEqual([
      {
        id: "demographic_98765",
        name: "demographic_98765",
        label: "Which best describes your gender identity?",
        type: "select",
        required: false,
        section: "demographic",
        options: [
          { label: "Man", value: "1111" },
          { label: "Prefer not to say", value: "3333" },
        ],
      },
    ]);
  });

  it("excludes compliance and demographic fields from LLM reasoning prompts", async () => {
    const spy = vi
      .spyOn(generateTextModule, "generateValidatedJsonWithFallback")
      .mockImplementation(async ({ prompt, validate }) => {
        expect(prompt).not.toContain("veteran_status");
        expect(prompt).not.toContain("demographic_98765");
        return {
          provider: "gemini",
          data: validate({
            fitSummary: "Strong backend fit.",
            answers: [
              {
                id: "first_name",
                answer: "Ada",
                source: "profile",
              },
            ],
          }),
        };
      });

    const result = await prepareAgentAnswers({
      profile: {
        personalInfo: { fullName: "Ada Lovelace", email: "ada@example.com" },
        skills: ["TypeScript"],
        workExperience: [],
        education: [],
        projects: [],
        certifications: [],
      },
      job: {
        title: "Backend Engineer",
        company: "Affirm",
        url: "https://job-boards.greenhouse.io/affirm/jobs/12345",
      },
      fields: [
        {
          id: "first_name",
          name: "first_name",
          label: "First Name",
          type: "text",
          required: true,
        },
        {
          id: "veteran_status",
          name: "veteran_status",
          label: "Veteran Status",
          type: "select",
          required: true,
          section: "compliance",
          options: [{ label: "I don't wish to answer", value: "3" }],
        },
        {
          id: "demographic_98765",
          name: "demographic_98765",
          label: "Gender",
          type: "select",
          required: false,
          section: "demographic",
          options: [{ label: "Prefer not to say", value: "3333" }],
        },
      ],
    });

    expect(spy).toHaveBeenCalledOnce();
    expect(result.fields).toEqual([
      {
        id: "first_name",
        name: "first_name",
        label: "First Name",
        type: "text",
        required: true,
        answer: "Ada",
        source: "profile",
      },
      {
        id: "veteran_status",
        name: "veteran_status",
        label: "Veteran Status",
        type: "select",
        required: true,
        section: "compliance",
        options: [{ label: "I don't wish to answer", value: "3" }],
        answer: null,
        source: "missing",
      },
      {
        id: "demographic_98765",
        name: "demographic_98765",
        label: "Gender",
        type: "select",
        required: false,
        section: "demographic",
        options: [{ label: "Prefer not to say", value: "3333" }],
        answer: null,
        source: "missing",
      },
    ]);
  });

  it("extracts Lever custom questions and detects CAPTCHA widgets in HTML", () => {
    const html = `
      <ul>
        <li class="application-question">
          <div class="application-label">LinkedIn Profile*</div>
          <input type="text" name="cards[abc][field0]" required />
        </li>
        <li class="application-question">
          <div class="application-label">Preferred Location</div>
          <select name="cards[abc][field1]">
            <option value="remote">Remote</option>
            <option value="nyc">New York</option>
          </select>
        </li>
        <li class="application-question custom-question">
          <div class="application-label">Select your English level from the following. <span class="required">✱</span></div>
          <div class="application-field">
            <ul class="multiple-choice">
              <li><label><input type="radio" name="cards[abc][field2]" value="No Proficiency" required /> No Proficiency</label></li>
              <li><label><input type="radio" name="cards[abc][field2]" value="Elementary Proficiency" /> Elementary Proficiency</label></li>
              <li><label><input type="radio" name="cards[abc][field2]" value="Limited Working Proficiency" /> Limited Working Proficiency</label></li>
              <li><label><input type="radio" name="cards[abc][field2]" value="Professional Proficiency" /> Professional Proficiency</label></li>
              <li><label><input type="radio" name="cards[abc][field2]" value="Native / Bilingual Proficiency" /> Native / Bilingual Proficiency</label></li>
            </ul>
          </div>
        </li>
      </ul>
      <div class="cf-turnstile" data-sitekey="xyz"></div>
    `;

    expect(detectCaptchaInHtml(html)).toBe(true);
    expect(extractLeverCustomQuestionsFromHtml(html)).toEqual([
      {
        id: "cards[abc][field0]",
        name: "cards[abc][field0]",
        label: "LinkedIn Profile",
        type: "url",
        required: true,
      },
      {
        id: "cards[abc][field1]",
        name: "cards[abc][field1]",
        label: "Preferred Location",
        type: "select",
        required: false,
        options: [
          { label: "Remote", value: "remote" },
          { label: "New York", value: "nyc" },
        ],
      },
      {
        id: "cards[abc][field2]",
        name: "cards[abc][field2]",
        label: "Select your English level from the following.",
        type: "select",
        required: true,
        options: [
          { label: "No Proficiency", value: "No Proficiency" },
          { label: "Elementary Proficiency", value: "Elementary Proficiency" },
          { label: "Limited Working Proficiency", value: "Limited Working Proficiency" },
          { label: "Professional Proficiency", value: "Professional Proficiency" },
          { label: "Native / Bilingual Proficiency", value: "Native / Bilingual Proficiency" },
        ],
      },
    ]);
  });

  it("marks Wellfound listings as non-auto-submittable and blocks unsupported domains", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("", { status: 404 })),
    );

    const wellfound = await inspectJobForm("https://wellfound.com/jobs/123-engineer");
    expect(wellfound.source).toBe("wellfound");
    expect(wellfound.canAutoSubmit).toBe(false);
    expect(wellfound.blockReason).toMatch(/Wellfound/i);

    await expect(
      inspectJobForm("https://evil.example.com/jobs/123"),
    ).rejects.toThrow("supported Scout provider");
  });
});

describe("profile prerequisites", () => {
  it("allows drafting without a resume PDF when basic profile details exist", () => {
    const result = validateProfileForPrepare(
      {
        personalInfo: { fullName: "Ada Lovelace", email: "ada@example.com" },
        skills: ["TypeScript"],
        workExperience: [],
      },
      undefined,
    );
    expect(result).toEqual({ valid: true, missing: [] });
  });

  it("blocks final submission when Resume PDF or required answers are missing", () => {
    const result = validateProfileForSubmit(
      {
        personalInfo: { fullName: "Ada Lovelace", email: "ada@example.com" },
        skills: ["TypeScript"],
        workExperience: [],
      },
      undefined,
      [
        { label: "First Name", type: "text", required: true, answer: "Ada" },
        { label: "Work Authorization", type: "select", required: true, answer: null },
      ],
    );

    expect(result.valid).toBe(false);
    expect(result.missingProfile).toContain("Uploaded Resume PDF");
    expect(result.missingFields).toEqual(["Work Authorization"]);
  });
});
