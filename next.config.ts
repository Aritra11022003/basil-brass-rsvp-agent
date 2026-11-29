import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  async redirects() {
    // Authorised exception to the M0 freeze: the public root opens the working RSVP evaluator. The interface demo stays at /dashboard.
    return [
      { source: "/", destination: "/lab", permanent: false },
      // Authorised exception: the older interface demo (demo host, avatar and sample data) is retired. Its routes lead to the new dashboard.
      { source: "/dashboard", destination: "/lab", permanent: false },
      { source: "/dashboard/:path*", destination: "/lab", permanent: false },
      { source: "/events", destination: "/lab", permanent: false },
      { source: "/guests", destination: "/lab", permanent: false },
    ];
  },
  turbopack: {
    root: path.resolve(import.meta.dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
