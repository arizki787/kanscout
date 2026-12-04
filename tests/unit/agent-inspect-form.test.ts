import { afterEach, describe, expect, it, vi } from "vitest";
import {
  detectCaptchaInHtml,
  extractLeverCustomQuestionsFromHtml,
  inspectJobForm,
  normalizeGreenhouseQuestions,
  parseGreenhouseTarget,
} from "@/lib/agent/inspect-form";
import {
  validateProfileForPrepare,
  validateProfileForSubmit,
} from "@/lib/agent/profile-prerequisites";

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

  it("normalizes Greenhouse API questions and skips file upload fields", () => {
    const fields = normalizeGreenhouseQuestions([
      {
        label: "Resume/CV",
        required: true,
        fields: [{ name: "resume", type: "input_file" }],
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
