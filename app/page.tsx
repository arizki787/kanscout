import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button"
import { ArrowRight, Briefcase, CheckCircle2, TrendingUp } from "lucide-react";
import ImageTabs from "@/components/image-tabs";

export const metadata: Metadata = {
  alternates: {
    canonical: "/",
  },
};

const faqs = [
  {
    question: "What is Kanscout?",
    answer:
      "Kanscout is a visual Kanban board and job application tracker that helps job seekers organize target roles, notes, interview schedules, and application statuses from discovery to offer.",
  },
  {
    question: "Is Kanscout free to use?",
    answer:
      "Yes. Kanscout is free to start with no credit card required, allowing you to manage your job search pipeline and track applications in one place.",
  },
  {
    question: "How does Kanscout help organize my job search?",
    answer:
      "You can customize Kanban columns for every stage of your job hunt—such as Wishlist, Applied, Interviewing, and Offer—and keep company details, job URLs, and notes organized on one board.",
  },
  {
    question: "Does Kanscout support AI resume matching and analytics?",
    answer:
      "Yes. Kanscout includes built-in analytics to visualize your application pipeline and AI-powered resume matching to help you evaluate opportunities faster.",
  },
];

const faqJsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faqs.map((faq) => ({
    "@type": "Question",
    name: faq.question,
    acceptedAnswer: {
      "@type": "Answer",
      text: faq.answer,
    },
  })),
};

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <main className="flex-1">
        {/* titles section */}
        <section className="container mx-auto px-4 py-14 sm:py-24 lg:py-32">
          <div className="mx-auto max-w-4xl text-center">
            <h1 className="text-black mb-6 text-3xl sm:text-5xl font-bold">
              Scout jobs and track applications with <span className="text-primary">Kanscout</span>
            </h1>
            <p className="text-muted-foreground mb-10 text-base sm:text-xl max-w-2xl mx-auto">
              An intuitive visual Kanban board designed for looking for jobs, organizing your job search, and tracking every application from discovery to offer.
            </p>
            <div className="flex flex-col items-center gap-4">
              <Link href="/sign-up">
                <Button size="lg" className="h-12 px-8 text-lg font-medium">
                  Start for free <ArrowRight className="ml-3"/>
                </Button>
              </Link>
              <p className="text-sm text-muted-foreground">Free forever. No credit card required</p>
            </div>
          </div>
        </section>
        {/* hero images */}
        <ImageTabs/>
        {/* features section */}
        <section className="border-t border-gray-200 bg-white py-16 sm:py-24">
          <div className="container mx-auto px-4">
            <div className="grid gap-8 md:gap-12 md:grid-cols-3">
              <div className="flex flex-col">
                <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                  <Briefcase className="h-6 w-6 text-primary" />
                </div>
                <h2 className="mb-3 text-2xl font-semibold text-black">
                  Scout Opportunities
                </h2>
                <p className="text-muted-foreground">
                  Organize your job search seamlessly. Store target roles and customize Kanban columns for every stage of looking for a job.
                </p>
              </div>
              <div className="flex flex-col">
                <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                  <TrendingUp className="h-6 w-6 text-primary" />
                </div>
                <h2 className="mb-3 text-2xl font-semibold text-black">
                  Kanban Application Tracker
                </h2>
                <p className="text-muted-foreground">
                  Track job application progress from wishlist to interview to final offer with visual Kanban boards.
                </p>
              </div>
              <div className="flex flex-col">
                <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                  <CheckCircle2 className="h-6 w-6 text-primary" />
                </div>
                <h2 className="mb-3 text-2xl font-semibold text-black">
                  All-in-One Dashboard
                </h2>
                <p className="text-muted-foreground">
                  Never lose track of a job application. Keep all notes, interview schedules, and application statuses in one central place with Kanscout.
                </p>
              </div>
            </div>
          </div>
        </section>
        {/* faq section */}
        <section className="border-t border-gray-200 bg-white py-14 sm:py-20">
          <div className="container mx-auto px-4">
            <div className="mx-auto max-w-3xl">
              <h2 className="mb-10 text-center text-2xl sm:text-3xl font-bold text-black">
                Frequently Asked Questions
              </h2>
              <div className="space-y-6">
                {faqs.map((faq) => (
                  <div
                    key={faq.question}
                    className="rounded-lg border border-gray-200 p-6"
                  >
                    <h3 className="mb-2 text-lg font-semibold text-black">
                      {faq.question}
                    </h3>
                    <p className="text-muted-foreground">{faq.answer}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(faqJsonLd).replace(/</g, "\\u003c"),
        }}
      />
    </div>
  );
}
