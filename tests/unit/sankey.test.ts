import { describe, it, expect } from "vitest";
import {
  buildPipelineSankeyData,
  resolveJobStagePath,
  SANKEY_NODE_LABELS,
} from "@/lib/analytics/sankey";
import {
  PIPELINE_COLUMNS,
  type Board,
  type JobApplication,
  type JobStatus,
} from "@/lib/models/models.types";

function makeJob(
  id: string,
  status: JobStatus,
  historyStatuses?: JobStatus[]
): JobApplication {
  return {
    _id: id,
    userId: "user-1",
    company: `Company ${id}`,
    position: "Engineer",
    status,
    columnEnteredAt: new Date("2026-01-01T00:00:00.000Z"),
    statusHistory: historyStatuses?.map((s, idx) => ({
      status: s,
      enteredAt: new Date(Date.UTC(2026, 0, 1 + idx)).toISOString(),
    })),
  };
}

function makeBoard(jobs: JobApplication[]): Board {
  return {
    _id: "job-hunt",
    name: "Job Hunt",
    columns: PIPELINE_COLUMNS.map((col, order) => ({
      _id: col.status,
      status: col.status,
      name: col.name,
      order,
      jobApplications: jobs.filter((job) => job.status === col.status),
    })),
  };
}

describe("lib/analytics/sankey", () => {
  it("returns empty data for null, empty, or wishlist-only boards", () => {
    expect(buildPipelineSankeyData(null)).toEqual({
      nodes: [],
      links: [],
      totalJobs: 0,
    });
    expect(buildPipelineSankeyData(makeBoard([]))).toEqual({
      nodes: [],
      links: [],
      totalJobs: 0,
    });
    expect(
      buildPipelineSankeyData(
        makeBoard([makeJob("1", "wishlist"), makeJob("2", "wishlist")])
      )
    ).toEqual({
      nodes: [],
      links: [],
      totalJobs: 0,
    });
  });

  it("reports totalJobs with empty links when all submitted jobs are still in Applied", () => {
    const data = buildPipelineSankeyData(
      makeBoard([
        makeJob("1", "wishlist"),
        makeJob("2", "applied", ["wishlist", "applied"]),
        makeJob("3", "applied", ["applied"]),
      ])
    );

    expect(data).toEqual({
      nodes: [],
      links: [],
      totalJobs: 2,
    });
  });

  it("infers canonical paths starting from Applied for legacy jobs without statusHistory", () => {
    expect(resolveJobStagePath(makeJob("1", "wishlist"))).toEqual([]);
    expect(resolveJobStagePath(makeJob("2", "applied"))).toEqual(["applied"]);
    expect(resolveJobStagePath(makeJob("3", "interviewing"))).toEqual([
      "applied",
      "interviewing",
    ]);
    expect(resolveJobStagePath(makeJob("4", "offer"))).toEqual([
      "applied",
      "interviewing",
      "offer",
    ]);
    expect(resolveJobStagePath(makeJob("5", "rejected"))).toEqual([
      "applied",
      "rejected",
    ]);
    expect(resolveJobStagePath(makeJob("6", "ghosted"))).toEqual([
      "applied",
      "ghosted",
    ]);
  });

  it("excludes Wish List and uses statusHistory to distinguish pre- and post-interview outcomes", () => {
    const board = makeBoard([
      makeJob("1", "wishlist", ["wishlist"]),
      makeJob("2", "applied", ["wishlist", "applied"]),
      makeJob("3", "applied", ["applied"]),
      makeJob("4", "rejected", ["applied", "rejected"]),
      makeJob("5", "rejected", ["applied", "interviewing", "rejected"]),
      makeJob("6", "ghosted", ["applied", "interviewing", "ghosted"]),
      makeJob("7", "offer", ["wishlist", "applied", "interviewing", "offer"]),
    ]);

    const data = buildPipelineSankeyData(board);

    expect(data.totalJobs).toBe(6);

    const allowedLabels = new Set(Object.values(SANKEY_NODE_LABELS));
    for (const node of data.nodes) {
      expect(allowedLabels.has(node.name)).toBe(true);
    }

    const linkValue = (sourceId: string, targetId: string) =>
      data.links.find((l) => l.sourceId === sourceId && l.targetId === targetId)
        ?.value;

    expect(linkValue("applied", "interviewing")).toBe(3); // jobs 5, 6, 7
    expect(linkValue("applied", "rejected")).toBe(1); // job 4
    expect(linkValue("interviewing", "rejected")).toBe(1); // job 5
    expect(linkValue("interviewing", "ghosted")).toBe(1); // job 6
    expect(linkValue("interviewing", "offer")).toBe(1); // job 7

    const appliedNode = data.nodes.find((n) => n.id === "applied");
    expect(appliedNode?.reachedCount).toBe(6);
    expect(appliedNode?.currentCount).toBe(2);
  });

  it("reverts accidental backward Kanban moves and always produces an acyclic graph", () => {
    const board = makeBoard([
      // Moved to interviewing by mistake, dragged back to applied, later rejected
      makeJob("1", "rejected", ["applied", "interviewing", "applied", "rejected"]),
      // Dragged from rejected back to interviewing, then offer
      makeJob("2", "offer", ["applied", "rejected", "interviewing", "offer"]),
      // Dragged back to wishlist from applied (now excluded from pipeline)
      makeJob("3", "wishlist", ["wishlist", "applied", "wishlist"]),
    ]);

    expect(resolveJobStagePath(board.columns[4].jobApplications[0])).toEqual([
      "applied",
      "rejected",
    ]);
    expect(resolveJobStagePath(board.columns[3].jobApplications[0])).toEqual([
      "applied",
      "interviewing",
      "offer",
    ]);
    expect(resolveJobStagePath(board.columns[0].jobApplications[0])).toEqual([]);

    const data = buildPipelineSankeyData(board);
    for (const link of data.links) {
      expect(link.source).toBeLessThan(link.target);
    }
  });
});
