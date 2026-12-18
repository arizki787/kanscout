import type { Metadata } from "next";
import getBoard from "@/lib/data/board";
import { getSession } from "@/lib/auth/auth";
import { Board as BoardType } from "@/lib/models/models.types";
import { Suspense } from "react";
import AnalyticsPieChart from "@/components/analytics-pie-chart";
import AnalyticsSankeyChart from "@/components/analytics-sankey-chart";
import { buildPipelineSankeyData } from "@/lib/analytics/sankey";
import {
  JOB_SOURCES,
  JOB_SOURCE_COLORS,
  JOB_SOURCE_LABELS,
  inferJobSource,
  isJobSource,
  type JobSource,
} from "@/lib/job-source";

export const metadata: Metadata = {
  title: "Analytics",
  robots: {
    index: false,
    follow: false,
  },
};

function getSourceStatistics(board: BoardType | null): Record<JobSource, number> {
  const sourceCount = Object.fromEntries(
    JOB_SOURCES.map((source) => [source, 0])
  ) as Record<JobSource, number>;

  for (const column of board?.columns || []) {
    for (const job of column?.jobApplications || []) {
      const source = isJobSource(job.source)
        ? job.source
        : inferJobSource(job.jobUrl);
      sourceCount[source] += 1;
    }
  }

  return sourceCount;
}

async function AnalyticsPage() {
  const session = await getSession();
  const board = await getBoard(session?.user?.id ?? "", "");
  const sourceData = getSourceStatistics(board);
  const totalJobs = Object.values(sourceData).reduce(
    (sum, value) => sum + value,
    0,
  );
  const sankeyData = buildPipelineSankeyData(board);

  const sourceChartData = JOB_SOURCES.map((source) => ({
    name: JOB_SOURCE_LABELS[source],
    value: sourceData[source],
    color: JOB_SOURCE_COLORS[source],
  })).filter((entry) => entry.value > 0);

  return (
    <div className="max-w-7xl mx-auto space-y-6 sm:space-y-8 p-4 sm:p-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-primary">Analytics</h1>
        <p className="text-xs sm:text-sm text-muted-foreground mt-1">
          Take a look on your job status distribution and pipeline metrics.
        </p>
      </div>

      {/* Main Grid Section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 items-stretch">
        {/* Left Column: Pipeline Overview */}
        <div className="lg:col-span-2 min-w-0 bg-white rounded-xl border border-gray-200/80 p-4 sm:p-6 shadow-xs flex flex-col justify-between h-full">
          <div>
            <h2 className="text-base font-semibold text-gray-900 mb-1">
              Pipeline Overview
            </h2>
            <p className="text-xs text-muted-foreground">
              Conversion trajectory across stages.
            </p>
          </div>

          <div className="mt-4 flex-1 flex items-center min-w-0">
            <AnalyticsSankeyChart data={sankeyData} />
          </div>
        </div>

        {/* Right Column: Source Distribution Card */}
        <div className="min-w-0 bg-white rounded-xl border border-gray-200/80 p-4 sm:p-6 shadow-xs flex flex-col justify-between h-full">
          <div>
            <h2 className="text-base font-semibold text-gray-900 mb-1">
              Source Distribution
            </h2>
            <p className="text-xs text-muted-foreground mb-4">
              Breakdown of job boards and channels.
            </p>
          </div>
          <div className="flex-1 flex flex-col justify-between">
            <AnalyticsPieChart
              data={sourceChartData}
              total={totalJobs}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export default async function Analytics() {
  return (
    <Suspense
      fallback={
        <div className="max-w-7xl mx-auto p-4 sm:p-6 text-muted-foreground text-sm">
          Loading dashboard...
        </div>
      }
    >
      <AnalyticsPage />
    </Suspense>
  );
}
