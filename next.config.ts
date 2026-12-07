import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

// Security headers applied to every response. The Content-Security-Policy
// itself is set per-request by proxy.ts (it carries a script nonce, F10);
// everything else is static and lives here. img-src allows https/blob/data
// (receipt images are served from Vercel Blob URLs via the API route).
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "X-Frame-Options", value: "DENY" },
];

const nextConfig: NextConfig = {
  // Build identity for the "new version available" banner: on Vercel this
  // is the deployed commit; anywhere else it's "dev" and the banner never
  // fires. Inlined at build time so the browser bundle and the /api/version
  // route agree on what "current" means for a given deployment.
  env: {
    NEXT_PUBLIC_BUILD_ID: (process.env.VERCEL_GIT_COMMIT_SHA ?? "dev").slice(0, 12),
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

// Sentry build integration is opt-in, matching the runtime configs
// (see sentry.server.config.ts): without a DSN in the environment the
// config is exported exactly as defined above. No org/project/auth
// token is configured, so source-map upload skips cleanly; it can be
// enabled later by setting SENTRY_AUTH_TOKEN (plus org/project).
const sentryEnabled = Boolean(
  process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN,
);

export default sentryEnabled
  ? withSentryConfig(nextConfig, {
      silent: true,
      widenClientFileUpload: false,
    })
  : nextConfig;
