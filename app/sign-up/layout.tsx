import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sign Up",
  description:
    "Create a free Kanscout account to organize your job search and track applications with a visual Kanban board.",
  alternates: {
    canonical: "/sign-up",
  },
};

export default function SignUpLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
