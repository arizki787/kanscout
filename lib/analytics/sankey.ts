import {
  isJobStatus,
  type Board,
  type JobApplication,
  type JobStatus,
} from "@/lib/models/models.types";

export type SankeyNodeId = Exclude<JobStatus, "wishlist">;

export const SANKEY_NODE_COLORS: Record<SankeyNodeId, string> = {
  applied: "#3b82f6",
  interviewing: "#f59e0b",
  offer: "#10b981",
  rejected: "#ef4444",
  ghosted: "#6b7280",
};

export const SANKEY_NODE_LABELS: Record<SankeyNodeId, string> = {
  applied: "Applied",
  interviewing: "Interviewing",
  offer: "Offer",
  rejected: "Rejected",
  ghosted: "Ghosted",
};

const NODE_ORDER: SankeyNodeId[] = [
  "applied",
  "interviewing",
  "offer",
  "rejected",
  "ghosted",
];

type ActiveStage = "wishlist" | "applied" | "interviewing" | "offer";

const ACTIVE_STAGE_RANK: Record<ActiveStage, number> = {
  wishlist: 1,
  applied: 2,
  interviewing: 3,
  offer: 4,
};

function isActiveStage(status: JobStatus): status is ActiveStage {
  return (
    status === "wishlist" ||
    status === "applied" ||
    status === "interviewing" ||
    status === "offer"
  );
}

export interface PipelineSankeyNode {
  id: SankeyNodeId;
  name: string;
  color: string;
  reachedCount: number;
  currentCount: number;
}

export interface PipelineSankeyLink {
  source: number;
  target: number;
  value: number;
  sourceId: SankeyNodeId;
  targetId: SankeyNodeId;
  sourceColor: string;
  targetColor: string;
}

export interface PipelineSankeyData {
  nodes: PipelineSankeyNode[];
  links: PipelineSankeyLink[];
  totalJobs: number;
}

/**
 * Resolves a single job application into a strictly forward, cycle-free
 * path starting at "applied" and using only post-wishlist Kanban columns.
 * Returns [] for jobs still in "wishlist".
 */
export function resolveJobStagePath(
  job: Pick<JobApplication, "status" | "statusHistory">
): SankeyNodeId[] {
  const currentStatus: JobStatus = isJobStatus(job.status)
    ? job.status
    : "wishlist";

  if (currentStatus === "wishlist") {
    return [];
  }

  const validHistory: JobStatus[] = Array.isArray(job.statusHistory)
    ? job.statusHistory
        .map((entry) => entry?.status)
        .filter((status): status is JobStatus => isJobStatus(status))
    : [];

  // Legacy fallback for documents without statusHistory
  if (validHistory.length === 0) {
    switch (currentStatus) {
      case "applied":
        return ["applied"];
      case "interviewing":
        return ["applied", "interviewing"];
      case "offer":
        return ["applied", "interviewing", "offer"];
      case "rejected":
        return ["applied", "rejected"];
      case "ghosted":
        return ["applied", "ghosted"];
    }
  }

  // Ensure the timeline ends at the job's current status
  const timeline =
    validHistory[validHistory.length - 1] === currentStatus
      ? validHistory
      : [...validHistory, currentStatus];

  // Replay active stages monotonically so backward drags revert accidental hops
  let activeStages: ActiveStage[] = [];
  for (const status of timeline) {
    if (isActiveStage(status)) {
      const rank = ACTIVE_STAGE_RANK[status];
      activeStages = [
        ...activeStages.filter((stage) => ACTIVE_STAGE_RANK[stage] < rank),
        status,
      ];
    }
  }

  const visitedInterviewing =
    activeStages.includes("interviewing") || activeStages.includes("offer");

  switch (currentStatus) {
    case "applied":
      return ["applied"];
    case "interviewing":
      return ["applied", "interviewing"];
    case "offer":
      return ["applied", "interviewing", "offer"];
    case "rejected":
    case "ghosted":
      return visitedInterviewing
        ? ["applied", "interviewing", currentStatus]
        : ["applied", currentStatus];
  }
}

export function buildPipelineSankeyData(
  board: Board | null
): PipelineSankeyData {
  const jobs: JobApplication[] = [];
  for (const column of board?.columns ?? []) {
    for (const job of column?.jobApplications ?? []) {
      const status: JobStatus = isJobStatus(job.status)
        ? job.status
        : "wishlist";
      if (status !== "wishlist") {
        jobs.push(job);
      }
    }
  }

  const totalJobs = jobs.length;
  if (totalJobs === 0) {
    return { nodes: [], links: [], totalJobs: 0 };
  }

  const reachedCounts = new Map<SankeyNodeId, number>();
  const currentCounts = new Map<SankeyNodeId, number>();
  const linkCounts = new Map<string, number>();

  for (const job of jobs) {
    const status = job.status as SankeyNodeId;
    currentCounts.set(status, (currentCounts.get(status) ?? 0) + 1);

    const path = resolveJobStagePath(job);
    for (const nodeId of path) {
      reachedCounts.set(nodeId, (reachedCounts.get(nodeId) ?? 0) + 1);
    }
    for (let i = 0; i < path.length - 1; i++) {
      const key = `${path[i]}->${path[i + 1]}`;
      linkCounts.set(key, (linkCounts.get(key) ?? 0) + 1);
    }
  }

  const hasAnyLinks = Array.from(linkCounts.values()).some((v) => v > 0);
  if (!hasAnyLinks) {
    return { nodes: [], links: [], totalJobs };
  }

  const connectedIds = new Set<SankeyNodeId>();
  for (const [key, value] of linkCounts.entries()) {
    if (value > 0) {
      const [src, tgt] = key.split("->") as [SankeyNodeId, SankeyNodeId];
      connectedIds.add(src);
      connectedIds.add(tgt);
    }
  }

  const nodes: PipelineSankeyNode[] = [];
  const indexById = new Map<SankeyNodeId, number>();

  for (const nodeId of NODE_ORDER) {
    if (!connectedIds.has(nodeId)) continue;
    const reachedCount = reachedCounts.get(nodeId) ?? 0;

    indexById.set(nodeId, nodes.length);
    nodes.push({
      id: nodeId,
      name: SANKEY_NODE_LABELS[nodeId],
      color: SANKEY_NODE_COLORS[nodeId],
      reachedCount,
      currentCount: currentCounts.get(nodeId) ?? 0,
    });
  }

  const links: PipelineSankeyLink[] = [];
  // Order by target top-to-bottom and source descending (e.g. Interviewing before Applied)
  // so Recharts stacks incoming ribbons without twisting or crossing at shared targets.
  for (const targetId of NODE_ORDER) {
    const targetIndex = indexById.get(targetId);
    if (targetIndex === undefined) continue;

    for (let s = NODE_ORDER.length - 1; s >= 0; s--) {
      const sourceId = NODE_ORDER[s];
      const sourceIndex = indexById.get(sourceId);
      if (sourceIndex === undefined || targetIndex <= sourceIndex) continue;

      const value = linkCounts.get(`${sourceId}->${targetId}`) ?? 0;
      if (value <= 0) continue;

      links.push({
        source: sourceIndex,
        target: targetIndex,
        value,
        sourceId,
        targetId,
        sourceColor: SANKEY_NODE_COLORS[sourceId],
        targetColor: SANKEY_NODE_COLORS[targetId],
      });
    }
  }

  return { nodes, links, totalJobs };
}
