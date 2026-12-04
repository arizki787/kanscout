import { afterEach, describe, expect, it, vi } from "vitest";

const mockGenerateContent = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: mockGenerateContent };
  },
}));

import { prepareAgentAnswers } from "@/lib/ai/agent-apply";
import { generateValidatedJsonWithFallback } from "@/lib/ai/generate-text";

const originalGeminiApiKey = process.env.GEMINI_API_KEY;
const originalAgnesApiKey = process.env.AGNES_API_KEY;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  if (originalGeminiApiKey === undefined) {
    delete process.env.GEMINI_API_KEY;
  } else {
    process.env.GEMINI_API_KEY = originalGeminiApiKey;
  }
  if (originalAgnesApiKey === undefined) {
    delete process.env.AGNES_API_KEY;
  } else {
    process.env.AGNES_API_KEY = originalAgnesApiKey;
  }
});

describe("generateValidatedJsonWithFallback", () => {
  const validateSummary = (parsed: unknown) => {
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      typeof (parsed as { ok?: unknown }).ok !== "boolean"
    ) {
      throw new Error("Missing boolean ok field.");
    }
    return parsed as { ok: boolean };
  };

  it("uses Gemini first when it returns valid fenced JSON", async () => {
    process.env.GEMINI_API_KEY = "test-gemini";
    process.env.AGNES_API_KEY = "test-agnes";
    mockGenerateContent.mockResolvedValueOnce({
      text: '```json\n{"ok":true}\n```',
    });
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    await expect(
      generateValidatedJsonWithFallback({
        prompt: "Return ok",
        validate: validateSummary,
      }),
    ).resolves.toEqual({ data: { ok: true }, provider: "gemini" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("falls back to Agnes when Gemini returns malformed JSON", async () => {
    process.env.GEMINI_API_KEY = "test-gemini";
    process.env.AGNES_API_KEY = "test-agnes";
    mockGenerateContent.mockResolvedValueOnce({
      text: "{not-valid-json",
    });

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
        }),
        { headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", mockFetch);

    await expect(
      generateValidatedJsonWithFallback({
        prompt: "Return ok",
        validate: validateSummary,
      }),
    ).resolves.toEqual({ data: { ok: true }, provider: "agnes" });
    expect(mockGenerateContent).toHaveBeenCalledOnce();
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("falls back to Agnes when Gemini JSON fails schema validation", async () => {
    process.env.GEMINI_API_KEY = "test-gemini";
    process.env.AGNES_API_KEY = "test-agnes";
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({ wrongField: 123 }),
    });

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ ok: false }) } }],
        }),
        { headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", mockFetch);

    await expect(
      generateValidatedJsonWithFallback({
        prompt: "Return ok",
        validate: validateSummary,
      }),
    ).resolves.toEqual({ data: { ok: false }, provider: "agnes" });
  });
});

describe("prepareAgentAnswers", () => {
  it("normalizes answers, rejects hallucinated select options, and preserves missing required fields", async () => {
    process.env.GEMINI_API_KEY = "test-gemini";
    delete process.env.AGNES_API_KEY;

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        fitSummary: "Strong TypeScript and React match.",
        answers: [
          {
            id: "first_name",
            answer: null,
            source: "missing",
          },
          {
            id: "work_auth",
            answer: "Invented Visa Status",
            source: "inferred",
          },
          {
            id: "remote_ok",
            answer: "yes",
            source: "inferred",
          },
        ],
      }),
    });

    const result = await prepareAgentAnswers({
      profile: {
        personalInfo: {
          fullName: "Ada Lovelace",
          email: "ada@example.com",
        },
        skills: ["TypeScript", "React"],
        workExperience: [],
        education: [],
        projects: [],
        certifications: [],
      },
      job: {
        title: "Frontend Engineer",
        company: "Acme",
        url: "https://boards.greenhouse.io/acme/jobs/123",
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
          id: "work_auth",
          name: "work_auth",
          label: "Work Authorization",
          type: "select",
          required: true,
          options: [
            { label: "Authorized", value: "authorized" },
            { label: "Needs Sponsorship", value: "sponsorship" },
          ],
        },
        {
          id: "remote_ok",
          name: "remote_ok",
          label: "Able to work remote?",
          type: "boolean",
          required: false,
        },
      ],
    });

    expect(result.providerUsed).toBe("gemini");
    expect(result.fields[0]).toMatchObject({
      id: "first_name",
      answer: "Ada",
      source: "profile",
    });
    expect(result.fields[1]).toMatchObject({
      id: "work_auth",
      answer: null,
      source: "missing",
    });
    expect(result.fields[2]).toMatchObject({
      id: "remote_ok",
      answer: true,
      source: "inferred",
    });
  });
});
