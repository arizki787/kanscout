import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import CircularProgressBar from "@/components/profile/profile-completeness";
import AgentApplyDialog from "@/components/scout/agent-apply-dialog";
import { AgentStatusProvider } from "@/components/scout/agent-status-context";
import AIApplicationStatus from "@/components/scout/ai-application-status";
import JobListing from "@/components/scout/job-listing";
import { sanitizeJobApplicationDto } from "@/lib/agent/run-helpers";
import { getSession } from "@/lib/auth/auth";
import connectDB from "@/lib/db";
import { JobApplication, Profile } from "@/lib/models";
import type { JobApplication as JobApplicationDto } from "@/lib/models/models.types";
import { CheckCircle2, Circle } from "lucide-react";
import { Suspense } from "react";

export const metadata: Metadata = {
  title: "Scout",
  robots: {
    index: false,
    follow: false,
  },
};

async function AgentPageContent() {
  const session = await getSession();
  if (!session?.user) redirect("/sign-in");

  await connectDB();

  const [savedApplications, agentRuns, profile] = await Promise.all([
    JobApplication.find({
      userId: session.user.id,
      jobUrl: { $exists: true, $ne: "" },
    })
      .select("jobUrl")
      .limit(500)
      .lean(),
    JobApplication.find({
      userId: session.user.id,
      "agent.runId": { $exists: true },
    })
      .sort({ "agent.updatedAt": -1 })
      .limit(20)
      .lean(),
    Profile.findOne({ userId: session.user.id })
      .select(
        "skills workExperience education personalInfo.links.portfolio certifications resume.storagePath resume.fileName resume.fileSize",
      )
      .lean(),
  ]);

  const serializedAgentRuns = (
    JSON.parse(JSON.stringify(agentRuns)) as JobApplicationDto[]
  ).map(sanitizeJobApplicationDto);

  const profileTasks = [
    { id: 1, label: "Skills added", done: Boolean(profile?.skills?.length) },
    {
      id: 2,
      label: "Work experience added",
      done: Boolean(profile?.workExperience?.length),
    },
    {
      id: 3,
      label: "Education details",
      done: Boolean(profile?.education?.length),
    },
    {
      id: 4,
      label: "Portfolio link attached",
      done: Boolean(profile?.personalInfo?.links?.portfolio),
    },
    {
      id: 5,
      label: "Certifications uploaded",
      done: Boolean(profile?.certifications?.length),
    },
  ];
  const profileProgress = Math.round(
    (profileTasks.filter((task) => task.done).length / profileTasks.length) *
      100,
  );

  return (
    <main className="min-h-[calc(100dvh-4rem)] bg-background lg:h-[calc(100dvh-4rem)] lg:min-h-0 lg:overflow-hidden">
      <div className="mx-auto flex min-h-full w-full min-w-0 max-w-7xl flex-col space-y-6 px-4 py-8 sm:px-6 lg:h-full lg:min-h-0 lg:px-8">
        <header className="shrink-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-3xl font-semibold tracking-tight">
              Scout Jobs
            </h1>
            <span className="inline-flex items-center rounded-full border border-primary/20 bg-primary/10 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-primary">
              Beta
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            Discover open roles and find the ones that fit your experience.
            This feature is still being improved.
          </p>
        </header>

        <AgentStatusProvider
          initialApplications={serializedAgentRuns}
          initialHasResumePdf={Boolean(
            (profile as { resume?: { storagePath?: string } } | null)?.resume
              ?.storagePath,
          )}
          initialResumeFileName={
            (profile as { resume?: { fileName?: string } } | null)?.resume
              ?.fileName ?? null
          }
          initialResumeFileSize={
            (profile as { resume?: { fileSize?: number } } | null)?.resume
              ?.fileSize ?? null
          }
        >
          <div className="grid grid-cols-1 gap-6 lg:min-h-0 lg:flex-1 lg:grid-cols-[270px_minmax(0,1fr)]">
            <aside className="min-w-0 space-y-4 lg:min-h-0 lg:overflow-y-auto">
              <section className="min-w-0 rounded-xl border bg-card p-4 shadow-sm sm:p-5">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Profile completeness</h2>

                </div>
                <CircularProgressBar
                  progress={profileProgress}
                  size={112}
                  strokeWidth={9}
                />
                <div className="mt-4 space-y-2 border-t pt-4">
                  {profileTasks.map((task) => (
                    <div
                      key={task.id}
                      className="flex items-center gap-2 text-xs"
                    >
                      {task.done ? (
                        <CheckCircle2 className="size-3.5 shrink-0 text-primary" />
                      ) : (
                        <Circle className="size-3.5 shrink-0 text-muted-foreground/50" />
                      )}
                      <span
                        className={
                          task.done
                            ? "font-medium text-foreground"
                            : "text-muted-foreground"
                        }
                      >
                        {task.label}
                      </span>
                    </div>
                  ))}
                </div>
                {profileProgress < 100 && (
                  <Link
                    href="/profile"
                    className="mt-4 flex h-9 items-center justify-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/85"
                  >
                    Complete your profile
                  </Link>
                )}
              </section>

              <AIApplicationStatus />
            </aside>

            <JobListing
              initialSavedUrls={savedApplications
                .map((application) => application.jobUrl)
                .filter((url): url is string => Boolean(url))}
              profileProgress={profileProgress}
            />
          </div>
          <AgentApplyDialog />
        </AgentStatusProvider>
      </div>
    </main>
  );
}

export default function AgentPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-background">
          <div className="mx-auto max-w-7xl px-4 py-8 text-sm text-muted-foreground sm:px-6 lg:px-8">
            Loading job scout…
          </div>
        </main>
      }
    >
      <AgentPageContent />
    </Suspense>
  );
}
