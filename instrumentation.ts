// Next.js instrumentation hook: loads the Sentry runtime config that
// matches the current runtime. Each config is itself inert unless its
// DSN environment variable is set.
import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

// Captures errors thrown by Server Components, Server Actions, and
// route handlers. Inert when Sentry has not been initialized.
export const onRequestError = Sentry.captureRequestError;
