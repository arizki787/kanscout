import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractPostingDescription,
  fetchPostingDescription,
  normalizeBraveResult,
  resolveEnabledScoutSources,
  searchScoutedJobs,
} from "@/lib/scout/jobs";
import {
  formatJobPostedAt,
  getResultsPerSourceBatch,
  SCOUT_MAX_SEARCH_PAGES,
  SCOUT_SEARCH_RESULTS_PER_SOURCE_BATCH,
  SCOUT_TARGET_RESULTS_PER_PAGE,
} from "@/lib/scout/pagination";

const originalBraveApiKey = process.env.BRAVE_SEARCH_API_KEY;
const originalScoutEnabledSources = process.env.SCOUT_ENABLED_SOURCES;

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalBraveApiKey === undefined) {
    delete process.env.BRAVE_SEARCH_API_KEY;
  } else {
    process.env.BRAVE_SEARCH_API_KEY = originalBraveApiKey;
  }
  if (originalScoutEnabledSources === undefined) {
    delete process.env.SCOUT_ENABLED_SOURCES;
  } else {
    process.env.SCOUT_ENABLED_SOURCES = originalScoutEnabledSources;
  }
});

describe("job search pagination", () => {
  it("limits pagination to a bounded number of provider batches and scales per-source batch size", () => {
    expect(SCOUT_SEARCH_RESULTS_PER_SOURCE_BATCH).toBe(3);
    expect(SCOUT_TARGET_RESULTS_PER_PAGE).toBe(12);
    expect(SCOUT_MAX_SEARCH_PAGES).toBe(4);
    expect(getResultsPerSourceBatch(1)).toBe(12);
    expect(getResultsPerSourceBatch(2)).toBe(6);
    expect(getResultsPerSourceBatch(3)).toBe(4);
    expect(getResultsPerSourceBatch(4)).toBe(3);
  });
});

describe("resolveEnabledScoutSources", () => {
  it("defaults to greenhouse-only and supports toggling via env string", () => {
    expect(resolveEnabledScoutSources(undefined)).toEqual(["greenhouse"]);
    expect(resolveEnabledScoutSources("")).toEqual(["greenhouse"]);
    expect(resolveEnabledScoutSources("all")).toEqual([
      "greenhouse",
      "lever",
      "workable",
      "wellfound",
    ]);
    expect(resolveEnabledScoutSources("workable, greenhouse")).toEqual([
      "greenhouse",
      "workable",
    ]);
    expect(resolveEnabledScoutSources("unknown-source")).toEqual([
      "greenhouse",
    ]);
  });
});

describe("job posted-at formatting", () => {
  const now = new Date("2026-11-04T20:00:00Z");

  it("formats timestamps as days or months ago", () => {
    expect(formatJobPostedAt("2026-11-02T20:00:00Z", now)).toBe("2 days ago");
    expect(formatJobPostedAt("2026-10-05T20:00:00Z", now)).toBe("1 month ago");
    expect(formatJobPostedAt("2026-10-04T20:00:00Z", now)).toBe(
      "More than 1 month ago",
    );
    expect(formatJobPostedAt("2025-11-04T20:00:00Z", now)).toBe(
      "More than 1 month ago",
    );
  });

  it("preserves existing relative text and handles missing or invalid values", () => {
    expect(formatJobPostedAt("2 days ago", now)).toBe("2 days ago");
    expect(formatJobPostedAt(null, now)).toBeNull();
    expect(formatJobPostedAt("not a date", now)).toBe("not a date");
  });
});

describe("scouted job normalization", () => {
  it("normalizes a Brave result from an allowed provider", () => {
    const job = normalizeBraveResult(
      {
        title: "Senior Engineer at Acme",
        url: "https://boards.greenhouse.io/acme/jobs/123",
        description: "Build reliable services & collaborate with the team.",
        page_age: "2026-10-30T00:00:00Z",
      },
      "greenhouse",
    );

    expect(job).toMatchObject({
      title: "Senior Engineer",
      company: "Acme",
      source: "greenhouse",
      snippet: "Build reliable services & collaborate with the team.",
      postedAt: "2026-10-30T00:00:00Z",
    });

    const embedJob = normalizeBraveResult(
      {
        title: "Staff Engineer",
        url: "https://boards.greenhouse.io/embed/job_board?for=stripe&gh_jid=998877",
        description: "Lead platform architecture.",
      },
      "greenhouse",
    );
    expect(embedJob).toMatchObject({
      title: "Staff Engineer",
      company: "Stripe",
      source: "greenhouse",
    });
  });

  it("rejects insecure, unrelated, index-only, or mismatched provider URLs", () => {
    expect(
      normalizeBraveResult(
        {
          title: "Engineer",
          url: "http://boards.greenhouse.io/acme/jobs/123",
          description: "Job description",
        },
        "greenhouse",
      ),
    ).toBeNull();
    expect(
      normalizeBraveResult(
        {
          title: "Engineer",
          url: "https://example.com/jobs/123",
          description: "Job description",
        },
        "greenhouse",
      ),
    ).toBeNull();
    expect(
      normalizeBraveResult(
        {
          title: "Acme Jobs",
          url: "https://boards.greenhouse.io/acme",
          description: "Open positions at Acme",
        },
        "greenhouse",
      ),
    ).toBeNull();
    expect(
      normalizeBraveResult(
        {
          title: "Acme Embed Board",
          url: "https://boards.greenhouse.io/embed/job_board?for=acme",
          description: "Open positions at Acme",
        },
        "greenhouse",
      ),
    ).toBeNull();
    expect(
      normalizeBraveResult(
        {
          title: "Acme Lever Board",
          url: "https://jobs.lever.co/acme",
          description: "Open positions at Acme",
        },
        "lever",
      ),
    ).toBeNull();
    expect(
      normalizeBraveResult(
        {
          title: "Acme Workable Board",
          url: "https://apply.workable.com/acme/",
          description: "Open positions at Acme",
        },
        "workable",
      ),
    ).toBeNull();
  });
});

describe("job posting description extraction", () => {
  it("prefers the full JobPosting schema description", () => {
    const html = `<html><script type="application/ld+json">
      {"@type":"JobPosting","description":"<p>Build and maintain software systems for our customers.</p>"}
    </script><body>Navigation text</body></html>`;

    expect(extractPostingDescription(html)).toBe(
      "Build and maintain software systems for our customers.",
    );
  });

  it("strips HTML-entity-encoded markup in JobPosting schema descriptions", () => {
    const html = `<html><script type="application/ld+json">
      {"@type":"JobPosting","description":"&lt;div class=&quot;content-intro&quot;&gt;&lt;p&gt;&lt;strong&gt;&lt;span data-contrast=&quot;auto&quot;&gt;About Us&lt;/span&gt;&lt;/strong&gt;&lt;/p&gt;&lt;p&gt;Build reliable systems.&lt;/p&gt;&lt;/div&gt;"}
    </script></html>`;

    expect(extractPostingDescription(html)).toBe(
      "About Us\n\nBuild reliable systems.",
    );
  });

  it("does not treat a short page summary as a full description", () => {
    expect(
      extractPostingDescription(
        '<html><meta name="description" content="A short summary"></html>',
      ),
    ).toBeNull();
  });

  it("fetches descriptions only from supported HTTPS postings", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        `<script type="application/ld+json">{"@type":"JobPosting","description":"<p>Build and maintain software systems for our customers.</p>"}</script>`,
        { headers: { "content-type": "text/html" } },
      ),
    );
    vi.stubGlobal("fetch", mockFetch);

    await expect(
      fetchPostingDescription("https://jobs.lever.co/acme/123"),
    ).resolves.toBe("Build and maintain software systems for our customers.");

    expect(mockFetch).toHaveBeenCalledWith(
      "https://jobs.lever.co/acme/123",
      expect.objectContaining({ redirect: "error" }),
    );
    await expect(
      fetchPostingDescription("https://example.com/jobs/123"),
    ).resolves.toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe("searchScoutedJobs", () => {
  it("queries only Greenhouse by default with a full-page batch count", async () => {
    process.env.BRAVE_SEARCH_API_KEY = "test-key";
    delete process.env.SCOUT_ENABLED_SOURCES;

    const mockFetch = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        Response.json({
          query: { more_results_available: false },
          web: {
            results: [
              {
                title: "Senior React Engineer at Acme",
                url: "https://boards.greenhouse.io/acme/jobs/101",
                description: "Build frontend systems.",
                page_age: "2026-10-30T00:00:00Z",
              },
              {
                title: "Acme Career Index",
                url: "https://boards.greenhouse.io/acme",
                description: "Company board page that should be filtered out.",
              },
            ],
          },
        }),
    );
    vi.stubGlobal("fetch", mockFetch);

    const result = await searchScoutedJobs("React engineer", "Remote");

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const braveUrl = new URL(
      mockFetch.mock.calls[0][0] instanceof Request
        ? mockFetch.mock.calls[0][0].url
        : mockFetch.mock.calls[0][0].toString(),
    );
    expect(braveUrl.searchParams.get("q")).toContain("boards.greenhouse.io");
    expect(braveUrl.searchParams.get("count")).toBe(
      String(SCOUT_TARGET_RESULTS_PER_PAGE),
    );
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      source: "greenhouse",
      url: "https://boards.greenhouse.io/acme/jobs/101",
    });
    expect(result.hasMore).toBe(true);
  });

  it("searches all requested platforms when SCOUT_ENABLED_SOURCES=all", async () => {
    process.env.BRAVE_SEARCH_API_KEY = "test-key";
    process.env.SCOUT_ENABLED_SOURCES = "all";
    const postingUrls = {
      greenhouse: "https://boards.greenhouse.io/acme/jobs/1",
      lever: "https://jobs.lever.co/acme/2",
      workable: "https://apply.workable.com/acme/j/3",
      wellfound: "https://wellfound.com/jobs/4",
    };
    const mockFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        if (url.hostname === "api.search.brave.com") {
          const entry = Object.entries(postingUrls).find(([source]) =>
            url.searchParams.get("q")?.includes(`site:${{
              greenhouse: "boards.greenhouse.io",
              lever: "jobs.lever.co",
              workable: "apply.workable.com",
              wellfound: "wellfound.com",
            }[source as keyof typeof postingUrls]}`),
          );
          if (!entry) {
            return Response.json({
              query: { more_results_available: false },
              web: { results: [] },
            });
          }
          const [source, postingUrl] = entry;
          return Response.json({
            query: { more_results_available: false },
            web: {
              results: [
                {
                  title: `Engineer at ${source}`,
                  url: postingUrl,
                  description: "Search result summary",
                  page_age: "2026-10-30T00:00:00Z",
                },
              ],
            },
          });
        }

        const headers = new Headers(init?.headers);
        expect(headers.get("Accept")).toBe("text/html");
        return new Response(
          `<script type="application/ld+json">{"@type":"JobPosting","description":"<p>Build and maintain software systems for our customers.</p>"}</script>`,
          { headers: { "content-type": "text/html" } },
        );
      },
    );
    vi.stubGlobal("fetch", mockFetch);

    const result = await searchScoutedJobs("React engineer", "Jakarta");

    expect(result.jobs).toHaveLength(4);
    expect(result.unavailableSources).toEqual([]);
    expect(new Set(result.jobs.map((job) => job.source)).size).toBe(4);
    expect(result.jobs.every((job) => job.description === null)).toBe(true);
    // Brave reports `more_results_available: false` here, but later offsets
    // can still return results, so a non-empty page must keep paging.
    expect(result.hasMore).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(4);

    const braveHeaders = new Headers(mockFetch.mock.calls[0][1]?.headers);
    expect(braveHeaders.get("X-Subscription-Token")).toBe("test-key");
    const braveUrl = new URL(
      mockFetch.mock.calls[0][0] instanceof Request
        ? mockFetch.mock.calls[0][0].url
        : mockFetch.mock.calls[0][0].toString(),
    );
    expect(braveUrl.searchParams.get("q")).toContain("React engineer");
    expect(braveUrl.searchParams.get("q")).toContain("Jakarta");
    expect(braveUrl.searchParams.get("freshness")).toBe("pm");
  });

  it("requests and returns the next balanced batch of provider results when all sources are enabled", async () => {
    process.env.BRAVE_SEARCH_API_KEY = "test-key";
    process.env.SCOUT_ENABLED_SOURCES = "all";
    const sourceDetails = [
      ["greenhouse", "boards.greenhouse.io", "acme/jobs"],
      ["lever", "jobs.lever.co", "acme"],
      ["workable", "apply.workable.com", "acme/j"],
      ["wellfound", "wellfound.com", "jobs"],
    ] as const;
    const mockFetch = vi.fn(
      async (input: string | URL | Request) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        const source = sourceDetails.find(([, domain]) =>
          url.searchParams.get("q")?.includes(`site:${domain}`),
        );
        if (!source) return Response.json({ web: { results: [] } });
        const [sourceName, domain, path] = source;
        const offset = Number(url.searchParams.get("offset") ?? "0");
        const sourceResults = Array.from(
          { length: SCOUT_SEARCH_RESULTS_PER_SOURCE_BATCH },
          (_, index) =>
            sourceName === "greenhouse" && index > 0
              ? { title: null, url: null, description: null }
              : {
                  title: `Engineer ${index} at ${sourceName}`,
                  url: `https://${domain}/${path}/${offset * 100 + index}`,
                  description: "Search result summary",
                },
        );
        return Response.json({
          query: { more_results_available: true },
          web: { results: sourceResults },
        });
      },
    );
    vi.stubGlobal("fetch", mockFetch);

    const result = await searchScoutedJobs("React engineer", "Jakarta", 1);

    expect(result.jobs).toHaveLength(10);
    expect(new Set(result.jobs.map((job) => job.source)).size).toBe(4);
    expect(result.hasMore).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(4);
    for (const [input] of mockFetch.mock.calls) {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      expect(url.searchParams.get("count")).toBe(
        String(SCOUT_SEARCH_RESULTS_PER_SOURCE_BATCH),
      );
      expect(url.searchParams.get("offset")).toBe("1");
    }

    const finalResult = await searchScoutedJobs("React engineer", "Jakarta", 3);

    expect(finalResult.jobs).toHaveLength(4);
    expect(finalResult.hasMore).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(8);
    for (const [input] of mockFetch.mock.calls.slice(4)) {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      expect(url.searchParams.get("offset")).toBe("3");
    }
  });

  it("keeps paging when Brave reports no more results but a page has jobs", async () => {
    process.env.BRAVE_SEARCH_API_KEY = "test-key";
    delete process.env.SCOUT_ENABLED_SOURCES;
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const offset = Number(url.searchParams.get("offset"));
      // Real Brave responses for site-scoped queries always report
      // more_results_available: false, even when offset 1 has results.
      const results =
        offset < 2
          ? [
              {
                title: "Engineer at Acme",
                url: `https://boards.greenhouse.io/acme/jobs/${offset}`,
                description: "Search result summary",
              },
            ]
          : [];
      return Response.json({
        query: { more_results_available: false },
        web: { results },
      });
    });
    vi.stubGlobal("fetch", mockFetch);

    const first = await searchScoutedJobs("React engineer", "Jakarta", 0);
    expect(first.jobs).toHaveLength(1);
    expect(first.hasMore).toBe(true);

    const second = await searchScoutedJobs("React engineer", "Jakarta", 1);
    expect(second.jobs).toHaveLength(1);
    expect(second.hasMore).toBe(true);

    const third = await searchScoutedJobs("React engineer", "Jakarta", 2);
    expect(third.jobs).toHaveLength(0);
    expect(third.hasMore).toBe(false);
  });
});
