import { GoogleGenAI } from "@google/genai";

const REQUEST_TIMEOUT_MS = 20_000;
const AGNES_MODEL = "agnes-2.5-flash";

export type AIProviderName = "gemini" | "agnes";

interface GenerateTextOptions {
  prompt: string;
  json?: boolean;
  timeoutMs?: number;
}

export interface ValidatedJsonOptions<T> {
  prompt: string;
  validate: (parsed: unknown) => T;
  timeoutMs?: number;
}

interface ChatCompletion {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

export function stripMarkdownJsonFences(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match?.[1]?.trim() ?? trimmed;
}

export function parseAndValidateJson<T>(
  rawText: string,
  validate: (parsed: unknown) => T,
): T {
  const cleaned = stripMarkdownJsonFences(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (error) {
    throw new Error("AI provider returned invalid JSON.", { cause: error });
  }
  return validate(parsed);
}

async function generateTextWithGemini(
  apiKey: string,
  { prompt, json = false, timeoutMs = REQUEST_TIMEOUT_MS }: GenerateTextOptions,
): Promise<string> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: timeoutMs,
      retryOptions: { attempts: 1 },
    },
  });
  const response = await ai.models.generateContent({
    model: process.env.GEMINI_MODEL || "gemini-3.1-flash-lite",
    contents: prompt,
    ...(json ? { config: { responseMimeType: "application/json" } } : {}),
  });
  const text = response.text?.trim();
  if (!text) {
    throw new Error("Gemini returned an empty response.");
  }
  return text;
}

async function generateTextWithAgnes(
  apiKey: string,
  { prompt, json = false, timeoutMs = REQUEST_TIMEOUT_MS }: GenerateTextOptions,
): Promise<string> {
  const response = await fetch(
    "https://apihub.agnes-ai.com/v1/chat/completions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: AGNES_MODEL,
        messages: [{ role: "user", content: prompt }],
        ...(json ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    },
  );

  if (!response.ok) {
    const details = await response.text();
    throw new Error(
      `Agnes request failed (${response.status}): ${details || response.statusText}`,
    );
  }

  const result = (await response.json()) as ChatCompletion;
  const text = result.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new Error("Agnes returned an empty response.");
  }
  return text;
}

export async function generateTextWithFallback(
  options: GenerateTextOptions,
): Promise<string> {
  const geminiApiKey = process.env.GEMINI_API_KEY;
  const agnesApiKey = process.env.AGNES_API_KEY;

  if (geminiApiKey) {
    try {
      return await generateTextWithGemini(geminiApiKey, options);
    } catch (error) {
      if (!agnesApiKey) {
        throw new Error(
          "Gemini request failed and AGNES_API_KEY is not configured.",
          { cause: error },
        );
      }
      console.warn("[AI] Gemini request failed; using Agnes fallback.");
    }
  }

  if (!agnesApiKey) {
    throw new Error("GEMINI_API_KEY or AGNES_API_KEY is not configured.");
  }

  return generateTextWithAgnes(agnesApiKey, options);
}

/**
 * Runs Gemini first and falls back to Agnes on BOTH provider/network failures
 * and JSON parsing or schema-validation failures.
 */
export async function generateValidatedJsonWithFallback<T>(
  options: ValidatedJsonOptions<T>,
): Promise<{ data: T; provider: AIProviderName }> {
  const geminiApiKey = process.env.GEMINI_API_KEY;
  const agnesApiKey = process.env.AGNES_API_KEY;
  const requestOptions: GenerateTextOptions = {
    prompt: options.prompt,
    json: true,
    timeoutMs: options.timeoutMs,
  };

  if (geminiApiKey) {
    try {
      const raw = await generateTextWithGemini(geminiApiKey, requestOptions);
      return {
        data: parseAndValidateJson(raw, options.validate),
        provider: "gemini",
      };
    } catch (error) {
      if (!agnesApiKey) {
        throw new Error(
          "Gemini failed or returned invalid JSON, and AGNES_API_KEY is not configured.",
          { cause: error },
        );
      }
      console.warn(
        "[AI] Gemini failed or returned invalid JSON; using Agnes fallback.",
      );
    }
  }

  if (!agnesApiKey) {
    throw new Error("GEMINI_API_KEY or AGNES_API_KEY is not configured.");
  }

  const rawAgnes = await generateTextWithAgnes(agnesApiKey, requestOptions);
  return {
    data: parseAndValidateJson(rawAgnes, options.validate),
    provider: "agnes",
  };
}
