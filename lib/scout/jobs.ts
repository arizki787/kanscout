import { cacheLife } from "next/cache";
import { htmlToPlainText } from "@/lib/html-to-text";
import {
  inferJobSource,
  parseGreenhouseTarget,
  parseLeverTarget,
  parseWorkableTarget,
  type JobSource,
} from "@/lib/job-source";
import {
  getResultsPerSourceBatch,
  SCOUT_MAX_SEARCH_PAGES,
} from "@/lib/scout/pagination";

export type ScoutJobSource = Exclude<
  JobSource,
  "linkedin" | "jobstreet" | "indeed" | "glints" | "dealls" | "other"
>;

export interface ScoutedJob {
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  source: ScoutJobSource;
  snippet: string;
  description: string | null;
  postedAt: string | null;
}

export interface ScoutedJobsResult {
  jobs: ScoutedJob[];
  unavailableSources: string[];
  hasMore: boolean;
}

interface SearchSourceConfig {
  source: ScoutJobSource;
  domains: readonly string[];
  enabledByDefault: boolean;
  isValidPostingUrl: (url: URL) => boolean;
}

const SEARCH_SOURCE_CONFIG: readonly SearchSourceConfig[] = [
  {
    source: "greenhouse",
    domains: ["boards.greenhouse.io", "job-boards.greenhouse.io"],
    enabledByDefault: true,
    isValidPostingUrl: (url) => parseGreenhouseTarget(url) !== null,
  },
  {
    source: "lever",
    domains: ["jobs.lever.co"],
    enabledByDefault: false,
    isValidPostingUrl: (url) => parseLeverTarget(url) !== null,
  },
  {
    source: "workable",
    domains: ["apply.workable.com"],
    enabledByDefault: false,
    isValidPostingUrl: (url) => parseWorkableTarget(url) !== null,
  },
  {
    source: "wellfound",
    domains: ["wellfound.com"],
    enabledByDefault: false,
    isValidPostingUrl: (url) =>
      url.pathname.split("/").filter(Boolean).length >= 2,
  },
];

const DEFAULT_ENABLED_SOURCES: ScoutJobSource[] = SEARCH_SOURCE_CONFIG.filter(
  (entry) => entry.enabledByDefault,
).map((entry) => entry.source);

export function resolveEnabledScoutSources(
  rawEnv = process.env.SCOUT_ENABLED_SOURCES,
): ScoutJobSource[] {
  const trimmed = rawEnv?.trim();
  if (!trimmed) return [...DEFAULT_ENABLED_SOURCES];
  if (trimmed.toLowerCase() === "all") {
    return SEARCH_SOURCE_CONFIG.map((entry) => entry.source);
  }

  const requested = new Set(
    trimmed
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );
  const matched = SEARCH_SOURCE_CONFIG.filter((entry) =>
    requested.has(entry.source),
  ).map((entry) => entry.source);

  return matched.length > 0 ? matched : [...DEFAULT_ENABLED_SOURCES];
}

const MAX_JOBS = 40;
const MAX_DESCRIPTION_LENGTH = 12_000;
const MAX_HTML_BYTES = 1_000_000;

interface BraveWebResult {
  title?: unknown;
  url?: unknown;
  description?: unknown;
  page_age?: unknown;
  age?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function cleanText(value: string) {
  return htmlToPlainText(value);
}

function cleanDescription(value: string) {
  return htmlToPlainText(value, { preserveNewlines: true });
}

function normalizeJobTitle(title: string, company: string) {
  const cleaned = cleanText(title);
  const suffix = new RegExp(`\\s+(?:at|@|\\|)\\s+${company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
  return cleaned.replace(suffix, "").trim() || cleaned;
}

function formatCompanySlug(slug: string) {
  return slug
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function companyFromResult(
  title: string,
  url: URL,
  source: ScoutJobSource,
) {
  const titleMatch = cleanText(title).match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (titleMatch?.[2]) return titleMatch[2].trim();

  if (source === "wellfound") return "Company listed in posting";
  if (source === "greenhouse") {
    const ghTarget = parseGreenhouseTarget(url);
    if (ghTarget?.boardToken) {
      return formatCompanySlug(ghTarget.boardToken);
    }
  }
  const slug = url.pathname
    .split("/")
    .filter(Boolean)
    .find((segment) => !["job", "jobs", "careers", "positions"].includes(segment.toLowerCase()));
  if (!slug) return "Company";
  return formatCompanySlug(slug);
}

function parseBraveResponse(value: unknown) {
  const results =
    isRecord(value) && isRecord(value.web) && Array.isArray(value.web.results)
      ? value.web.results
      : [];
  const moreResultsAvailable =
    isRecord(value) &&
    isRecord(value.query) &&
    value.query.more_results_available === true;

  return { results, moreResultsAvailable };
}

export function normalizeBraveResult(
  value: unknown,
  source: ScoutJobSource,
): ScoutedJob | null {
  if (!isRecord(value)) return null;
  const result = value as BraveWebResult;
  if (
    typeof result.title !== "string" ||
    typeof result.url !== "string" ||
    typeof result.description !== "string"
  ) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(result.url);
  } catch {
    return null;
  }

  const sourceConfig = SEARCH_SOURCE_CONFIG.find(
    (entry) => entry.source === source,
  );
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    inferJobSource(url.href) !== source ||
    !sourceConfig?.isValidPostingUrl(url)
  ) {
    return null;
  }

  const snippet = cleanText(result.description).slice(0, 1_000);
  if (!snippet) return null;

  const company = companyFromResult(result.title, url, source);
  const title = normalizeJobTitle(result.title, company);

  return {
    id: url.href,
    title,
    company,
    location: "See listing",
    url: url.href,
    source,
    snippet,
    description: null,
    postedAt:
      typeof result.page_age === "string"
        ? result.page_age
        : typeof result.age === "string"
          ? result.age
          : null,
  };
}

function extractJobPostingDescription(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const description = extractJobPostingDescription(item);
      if (description) return description;
    }
    return null;
  }

  if (!isRecord(value)) return null;

  const type = value["@type"];
  const isJobPosting =
    type === "JobPosting" ||
    (Array.isArray(type) && type.includes("JobPosting"));
  if (isJobPosting && typeof value.description === "string") {
    return cleanDescription(value.description);
  }

  if (Array.isArray(value["@graph"])) {
    return extractJobPostingDescription(value["@graph"]);
  }
  return null;
}

export function extractPostingDescription(html: string): string | null {
  const jsonLdScripts = html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const script of jsonLdScripts) {
    try {
      const description = extractJobPostingDescription(JSON.parse(script[1]));
      if (description) return description.slice(0, MAX_DESCRIPTION_LENGTH);
    } catch {
      continue;
    }
  }

  const mainContent =
    html.match(/<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)>/i)?.[1] ??
    html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1];
  if (!mainContent) return null;
  const withoutNoise = mainContent.replace(
    /<(script|style|noscript|svg|nav|footer|header)\b[^>]*>[\s\S]*?<\/\1>/gi,
    " ",
  );
  const text = cleanDescription(withoutNoise);
  return text.length >= 200
    ? text.slice(0, MAX_DESCRIPTION_LENGTH)
    : null;
}

function isAllowedPostingUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const source = inferJobSource(url.href);
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    ["greenhouse", "lever", "workable", "wellfound"].includes(source)
  );
}

async function readLimitedBody(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_HTML_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    const remaining = MAX_HTML_BYTES - total;
    const chunk = value.subarray(0, remaining);
    chunks.push(chunk);
    total += chunk.byteLength;
    if (chunk.byteLength < value.byteLength) {
      await reader.cancel();
      break;
    }
    if (total >= MAX_HTML_BYTES) await reader.cancel();
  }

  return new TextDecoder().decode(
    chunks.reduce((all, chunk) => {
      const combined = new Uint8Array(all.length + chunk.length);
      combined.set(all);
      combined.set(chunk, all.length);
      return combined;
    }, new Uint8Array()),
  );
}

export async function fetchPostingDescription(url: string) {
  if (!isAllowedPostingUrl(url)) return null;

  try {
    const response = await fetch(url, {
      headers: { Accept: "text/html" },
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !contentType.toLowerCase().includes("text/html")) {
      return null;
    }
    return extractPostingDescription(await readLimitedBody(response));
  } catch {
    return null;
  }
}

async function searchSource(
  query: string,
  location: string,
  source: SearchSourceConfig,
  apiKey: string,
  page: number,
  resultsPerSource: number,
) {
  const searchQuery = [
    source.domains.length === 1
      ? `site:${source.domains[0]}`
      : `(${source.domains.map((domain) => `site:${domain}`).join(" OR ")})`,
    query || "job opening",
    location,
  ]
    .filter(Boolean)
    .join(" ");
  const endpoint = new URL("https://api.search.brave.com/res/v1/web/search");
  endpoint.searchParams.set("q", searchQuery);
  endpoint.searchParams.set("count", String(resultsPerSource));
  endpoint.searchParams.set("offset", String(page));
  endpoint.searchParams.set("freshness", "pm");

  const response = await fetch(endpoint, {
    headers: {
      Accept: "application/json",
      "X-Subscription-Token": apiKey,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`Brave Search returned HTTP ${response.status}.`);
  }

  const { results: rawResults, moreResultsAvailable } = parseBraveResponse(
    await response.json(),
  );
  const jobs: ScoutedJob[] = [];
  for (const item of rawResults) {
    const job = normalizeBraveResult(item, source.source);
    if (job) jobs.push(job);
  }
  return { jobs, moreResultsAvailable };
}

async function searchScoutedJobsCached(
  rawQuery: string,
  rawLocation: string,
  page: number,
  enabledSources: ScoutJobSource[],
): Promise<ScoutedJobsResult> {
  "use cache";
  cacheLife("minutes");

  if (
    !Number.isInteger(page) ||
    page < 0 ||
    page >= SCOUT_MAX_SEARCH_PAGES
  ) {
    throw new Error("Invalid job search page.");
  }

  const apiKey = process.env.BRAVE_SEARCH_API_KEY;
  if (!apiKey) {
    throw new Error("BRAVE_SEARCH_API_KEY is not configured.");
  }

  const configuredActiveSources = SEARCH_SOURCE_CONFIG.filter((entry) =>
    enabledSources.includes(entry.source),
  );
  const activeSources =
    configuredActiveSources.length > 0
      ? configuredActiveSources
      : SEARCH_SOURCE_CONFIG.filter((entry) => entry.enabledByDefault);

  const resultsPerSource = getResultsPerSourceBatch(activeSources.length);
  const maxJobsPerPage = resultsPerSource * activeSources.length;

  const query = rawQuery.trim().slice(0, 120);
  const location = rawLocation.trim().slice(0, 80);
  const responses = await Promise.all(
    activeSources.map(async (source) => {
      try {
        return {
          source,
          result: await searchSource(
            query,
            location,
            source,
            apiKey,
            page,
            resultsPerSource,
          ),
        };
      } catch (error) {
        console.error(
          `[Agent Jobs] ${source.source} search failed:`,
          error,
        );
        return { source, result: null };
      }
    }),
  );

  const unavailableSources = responses
    .filter((response) => response.result === null)
    .map((response) => response.source.source);
  const jobsBySource = responses.map((response) => response.result?.jobs ?? []);
  const candidates: ScoutedJob[] = [];
  const maxJobsThisPage = Math.min(
    maxJobsPerPage,
    MAX_JOBS - page * maxJobsPerPage,
  );
  for (let index = 0; candidates.length < maxJobsThisPage; index += 1) {
    const round = jobsBySource
      .map((sourceJobs) => sourceJobs[index])
      .filter((job): job is ScoutedJob => Boolean(job));
    if (round.length === 0) break;
    candidates.push(...round.slice(0, maxJobsThisPage - candidates.length));
  }

  if (candidates.length === 0 && unavailableSources.length > 0) {
    throw new Error("No job search sources are available right now.");
  }

  const unique = new Map<string, ScoutedJob>();
  for (const job of candidates) {
    if (!unique.has(job.url)) unique.set(job.url, job);
  }

  const jobs = [...unique.values()].slice(0, MAX_JOBS);
  // Brave's `query.more_results_available` is unreliable for site-scoped
  // queries: it reports false even when later offsets still return results.
  // Keep paging while this page produced jobs, bounded by the page cap.
  const hasMore =
    page < SCOUT_MAX_SEARCH_PAGES - 1 &&
    jobs.length > 0 &&
    page * maxJobsPerPage + jobs.length < MAX_JOBS;

  return {
    jobs,
    unavailableSources,
    hasMore,
  };
}

export async function searchScoutedJobs(
  rawQuery: string,
  rawLocation: string,
  page = 0,
): Promise<ScoutedJobsResult> {
  const enabledSources = resolveEnabledScoutSources();
  return searchScoutedJobsCached(rawQuery, rawLocation, page, enabledSources);
}
