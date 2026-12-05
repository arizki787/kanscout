"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Layer, ResponsiveContainer, Sankey, Tooltip } from "recharts";
import type { LinkProps, NodeProps } from "recharts/types/chart/Sankey";
import type {
  PipelineSankeyData,
  PipelineSankeyLink,
  PipelineSankeyNode,
} from "@/lib/analytics/sankey";

interface AnalyticsSankeyChartProps {
  data: PipelineSankeyData;
}

type SankeyNodePayload = PipelineSankeyNode & {
  depth?: number;
  value?: number;
  sourceLinks?: number[];
  targetLinks?: number[];
};

type SankeyLinkPayload = PipelineSankeyLink & {
  source: SankeyNodePayload;
  target: SankeyNodePayload;
};

interface TooltipEntry {
  name?: string;
  value?: number;
  payload?: {
    payload?: SankeyNodePayload | SankeyLinkPayload;
    source?: SankeyNodePayload;
    target?: SankeyNodePayload;
    value?: number;
    name?: string;
    color?: string;
    reachedCount?: number;
    currentCount?: number;
  };
}

function isLinkPayload(
  value: unknown
): value is {
  source: SankeyNodePayload;
  target: SankeyNodePayload;
  value: number;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "source" in value &&
    "target" in value &&
    typeof (value as { source?: unknown }).source === "object" &&
    typeof (value as { target?: unknown }).target === "object"
  );
}

function SankeyTooltip({
  active,
  payload,
  totalJobs,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  totalJobs: number;
}) {
  if (!active || !payload || payload.length === 0) return null;

  const entry = payload[0];
  const raw = entry?.payload?.payload ?? entry?.payload;
  if (!raw) return null;

  if (isLinkPayload(raw)) {
    const count = Number(raw.value ?? entry.value ?? 0);
    const sourceTotal = Number(
      raw.source.reachedCount ?? raw.source.value ?? totalJobs
    );
    const pct =
      sourceTotal > 0 ? ((count / sourceTotal) * 100).toFixed(1) : "0";

    return (
      <div className="rounded-xl border border-gray-200 bg-white px-3.5 py-2 shadow-sm text-[13px]">
        <div className="font-semibold text-gray-900">
          {raw.source.name} &rarr; {raw.target.name}
        </div>
        <div className="text-gray-600 mt-0.5">
          <span className="font-semibold text-gray-900">{count}</span>{" "}
          {count === 1 ? "job" : "jobs"}{" "}
          <span className="text-muted-foreground">({pct}%)</span>
        </div>
      </div>
    );
  }

  const node = raw as SankeyNodePayload;
  const reached = Number(node.reachedCount ?? node.value ?? entry.value ?? 0);
  const current = Number(node.currentCount ?? 0);
  const pct = totalJobs > 0 ? ((reached / totalJobs) * 100).toFixed(1) : "0";
  const showActiveNote = current !== reached;

  return (
    <div className="rounded-xl border border-gray-200 bg-white px-3.5 py-2 shadow-sm text-[13px]">
      <div className="flex items-center gap-2 font-semibold text-gray-900">
        <span
          className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
          style={{ backgroundColor: node.color ?? "#64748b" }}
        />
        <span>{node.name ?? entry.name}</span>
      </div>
      <div className="text-gray-600 mt-0.5">
        <span className="font-semibold text-gray-900">{reached}</span>{" "}
        {reached === 1 ? "job" : "jobs"}{" "}
        <span className="text-muted-foreground">({pct}%)</span>
      </div>
      {showActiveNote && (
        <div className="text-xs text-muted-foreground mt-0.5">
          {current} currently in {node.name}
        </div>
      )}
    </div>
  );
}

export default function AnalyticsSankeyChart({
  data,
}: AnalyticsSankeyChartProps) {
  const gradientPrefix = useId().replace(/:/g, "");
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState<number | null>(null);
  const [hoveredLinkIndex, setHoveredLinkIndex] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const nextWidth = Math.round(el.getBoundingClientRect().width);
      if (nextWidth > 0) {
        setContainerWidth((prev) => (prev === nextWidth ? prev : nextWidth));
      }
    };

    updateWidth();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  if (data.totalJobs === 0) {
    return (
      <div className="flex items-center justify-center h-[200px] sm:h-[220px] text-muted-foreground text-sm text-center px-4">
        No submitted applications yet
      </div>
    );
  }

  if (data.links.length === 0) {
    return (
      <div className="flex items-center justify-center h-[200px] sm:h-[220px] text-muted-foreground text-sm text-center px-4">
        {data.totalJobs}{" "}
        {data.totalJobs === 1 ? "application" : "applications"} in Applied — move
        jobs to Interviewing, Offer, Rejected, or Ghosted to see pipeline flow.
      </div>
    );
  }

  const isCompact = containerWidth !== null && containerWidth < 480;
  const isVeryNarrow = containerWidth !== null && containerWidth < 340;
  const fontSize = isVeryNarrow ? 9.5 : isCompact ? 10.5 : 12;
  const nodeWidth = isCompact ? 6 : 8;
  const nodePadding = isCompact ? 20 : 22;
  const labelOffset = isCompact ? 6 : 10;
  const chartHeight = isVeryNarrow ? 195 : isCompact ? 210 : 240;
  const chartMargin = isVeryNarrow
    ? { top: 16, right: 54, bottom: 16, left: 50 }
    : isCompact
      ? { top: 16, right: 62, bottom: 16, left: 56 }
      : { top: 14, right: 108, bottom: 14, left: 92 };

  function renderNode(props: NodeProps) {
    const { x, y, width, height, index, payload } = props;
    const node = payload as unknown as SankeyNodePayload;
    const isSink = (node.targetLinks?.length ?? 0) === 0;
    // Place root and intermediate labels to the left of their bar, and right-edge sink labels outside to the right.
    const labelX = isSink ? x + width + labelOffset : x - labelOffset;
    const textAnchor = isSink ? "start" : "end";
    const safeHeight = Math.max(height, 4);
    const labelY = y + safeHeight / 2;
    const count = node.reachedCount ?? node.value ?? 0;

    return (
      <Layer key={`sankey-node-${index}`}>
        <rect
          x={x}
          y={y}
          width={width}
          height={safeHeight}
          rx={isCompact ? 3 : 4}
          ry={isCompact ? 3 : 4}
          fill={node.color ?? "#64748b"}
        />
        <text
          x={labelX}
          y={labelY}
          textAnchor={textAnchor}
          dominantBaseline="central"
          fontSize={fontSize}
          fill="#111827"
          className="select-none pointer-events-none"
        >
          {isCompact ? (
            <>
              <tspan x={labelX} dy="-0.5em" fontWeight={500}>
                {node.name}
              </tspan>
              <tspan x={labelX} dy="1.15em" fontWeight={600} fill="#4b5563">
                {count}
              </tspan>
            </>
          ) : (
            <>
              <tspan fontWeight={500}>{node.name}</tspan>
              <tspan dx={5} fontWeight={600} fill="#4b5563">
                {count}
              </tspan>
            </>
          )}
        </text>
      </Layer>
    );
  }

  function renderLink(props: LinkProps) {
    const {
      sourceX,
      targetX,
      sourceY,
      targetY,
      sourceControlX,
      targetControlX,
      linkWidth,
      index,
    } = props;

    const half = Math.max(linkWidth, 2) / 2;
    const d = [
      `M${sourceX},${sourceY - half}`,
      `C${sourceControlX},${sourceY - half} ${targetControlX},${targetY - half} ${targetX},${targetY - half}`,
      `L${targetX},${targetY + half}`,
      `C${targetControlX},${targetY + half} ${sourceControlX},${sourceY + half} ${sourceX},${sourceY + half}`,
      "Z",
    ].join(" ");

    const isHovered = hoveredLinkIndex === index;

    return (
      <path
        key={`sankey-link-${index}`}
        d={d}
        fill={`url(#${gradientPrefix}-link-${index})`}
        fillOpacity={isHovered ? 0.44 : 0.22}
        stroke="none"
        className="transition-[fill-opacity] duration-150 cursor-pointer"
        onMouseEnter={() => setHoveredLinkIndex(index)}
        onMouseLeave={() => setHoveredLinkIndex(null)}
      />
    );
  }

  return (
    <div ref={containerRef} className="w-full min-w-0">
      <div className="w-full" style={{ height: chartHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          <Sankey
            data={{ nodes: data.nodes, links: data.links }}
            nodeWidth={nodeWidth}
            nodePadding={nodePadding}
            linkCurvature={0.45}
            sort={false}
            verticalAlign="top"
            align="justify"
            margin={chartMargin}
            node={renderNode}
            link={renderLink}
          >
            <defs>
              {data.links.map((link, index) => (
                <linearGradient
                  key={`grad-${index}`}
                  id={`${gradientPrefix}-link-${index}`}
                  x1="0%"
                  y1="0%"
                  x2="100%"
                  y2="0%"
                >
                  <stop offset="0%" stopColor={link.sourceColor} />
                  <stop offset="100%" stopColor={link.targetColor} />
                </linearGradient>
              ))}
            </defs>
            <Tooltip content={<SankeyTooltip totalJobs={data.totalJobs} />} />
          </Sankey>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
