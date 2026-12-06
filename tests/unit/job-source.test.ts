import { describe, it, expect } from "vitest";
import {
  inferJobSource,
  isJobSource,
  JOB_SOURCES,
  parseGreenhouseTarget,
  parseLeverTarget,
  parseWorkableTarget,
} from "@/lib/job-source";

describe("lib/job-source", () => {
  describe("isJobSource", () => {
    it("returns true for all valid JOB_SOURCES", () => {
      for (const source of JOB_SOURCES) {
        expect(isJobSource(source)).toBe(true);
      }
    });

    it("returns false for invalid strings and non-strings", () => {
      expect(isJobSource("invalid-source")).toBe(false);
      expect(isJobSource("")).toBe(false);
      expect(isJobSource(null)).toBe(false);
      expect(isJobSource(undefined)).toBe(false);
      expect(isJobSource(123)).toBe(false);
      expect(isJobSource({})).toBe(false);
    });
  });

  describe("inferJobSource", () => {
    it("returns 'other' for empty or missing inputs", () => {
      expect(inferJobSource()).toBe("other");
      expect(inferJobSource("")).toBe("other");
      expect(inferJobSource("   ")).toBe("other");
      expect(inferJobSource(null)).toBe("other");
    });

    it("identifies LinkedIn URLs", () => {
      expect(inferJobSource("https://www.linkedin.com/jobs/view/123456")).toBe("linkedin");
      expect(inferJobSource("linkedin.com/in/test")).toBe("linkedin");
      expect(inferJobSource("http://cn.linkedin.cn/jobs")).toBe("linkedin");
    });

    it("identifies JobStreet URLs", () => {
      expect(inferJobSource("https://www.jobstreet.co.id/en/job/123")).toBe("jobstreet");
      expect(inferJobSource("https://jobstreet.com/job/456")).toBe("jobstreet");
    });

    it("identifies Indeed URLs", () => {
      expect(inferJobSource("https://id.indeed.com/viewjob?jk=123")).toBe("indeed");
      expect(inferJobSource("https://www.indeed.com/cmp/company")).toBe("indeed");
    });

    it("identifies Glints URLs", () => {
      expect(inferJobSource("https://glints.com/id/opportunities/jobs/123")).toBe("glints");
      expect(inferJobSource("glints.com/jobs")).toBe("glints");
    });

    it("identifies Dealls URLs", () => {
      expect(inferJobSource("https://dealls.com/jobs/12345")).toBe("dealls");
      expect(inferJobSource("https://www.dealls.com/loker/software-engineer")).toBe("dealls");
      expect(inferJobSource("https://usedeall.com/jobs/view")).toBe("dealls");
      expect(inferJobSource("https://app.dealls.com/jobs")).toBe("dealls");
      expect(inferJobSource("dealls.id/jobs")).toBe("dealls");
    });

    it("identifies Greenhouse, Lever, Workable, and Wellfound URLs", () => {
      expect(inferJobSource("https://boards.greenhouse.io/acme/jobs/123")).toBe("greenhouse");
      expect(inferJobSource("https://jobs.lever.co/acme/123")).toBe("lever");
      expect(inferJobSource("https://apply.workable.com/acme/j/123")).toBe("workable");
      expect(inferJobSource("https://www.wellfound.com/jobs/123")).toBe("wellfound");
    });

    it("falls back to 'other' for unknown or malformed URLs", () => {
      expect(inferJobSource("https://example.com/careers/software-engineer")).toBe("other");
      expect(inferJobSource("not a valid url :// oops")).toBe("other");
      expect(inferJobSource("ftp://files.example.com")).toBe("other");
    });
  });

  describe("ATS posting target parsers", () => {
    it("parses Greenhouse posting targets and rejects board index URLs", () => {
      expect(
        parseGreenhouseTarget(
          new URL("https://boards.greenhouse.io/acme/jobs/12345"),
        ),
      ).toEqual({ boardToken: "acme", jobId: "12345" });

      expect(
        parseGreenhouseTarget(
          new URL("https://job-boards.greenhouse.io/figma?gh_jid=998877"),
        ),
      ).toEqual({ boardToken: "figma", jobId: "998877" });

      expect(
        parseGreenhouseTarget(
          new URL(
            "https://boards.greenhouse.io/embed/job_board?for=stripe&gh_jid=998877",
          ),
        ),
      ).toEqual({ boardToken: "stripe", jobId: "998877" });

      expect(
        parseGreenhouseTarget(new URL("https://boards.greenhouse.io/stripe")),
      ).toBeNull();
      expect(
        parseGreenhouseTarget(
          new URL("https://boards.greenhouse.io/embed/job_board?for=stripe"),
        ),
      ).toBeNull();
    });

    it("parses Lever posting targets and rejects company index URLs", () => {
      expect(
        parseLeverTarget(new URL("https://jobs.lever.co/acme/abc-123")),
      ).toEqual({ company: "acme", postingId: "abc-123" });

      expect(
        parseLeverTarget(new URL("https://jobs.lever.co/acme")),
      ).toBeNull();
    });

    it("parses Workable posting targets and rejects company index URLs", () => {
      expect(
        parseWorkableTarget(
          new URL("https://apply.workable.com/acme/j/ABC123/"),
        ),
      ).toEqual({ company: "acme", shortcode: "ABC123" });

      expect(
        parseWorkableTarget(new URL("https://apply.workable.com/acme/")),
      ).toBeNull();
    });
  });
});
