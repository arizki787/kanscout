import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdfjs-dist", "playwright-core"],
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
