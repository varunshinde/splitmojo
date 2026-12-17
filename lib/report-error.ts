import * as Sentry from "@sentry/nextjs";

// Internal failure reporting for auth flows (#143). Infrastructure
// failures must never be masked as user errors, but they also must
// never leak account details: only the flow name is tagged — no
// email, password, token, or request data is attached. Inert when
// Sentry has no DSN configured (see sentry.server.config.ts).
export function reportAuthFailure(flow: string, error: unknown): void {
  try {
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      tags: { flow },
    });
  } catch {
    // Reporting must never break the flow it reports on.
  }
}
