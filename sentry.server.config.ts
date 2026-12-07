// Sentry server-side (Node.js runtime) initialization.
//
// Error tracking is opt-in: without a SENTRY_DSN in the environment this
// file does nothing — no init, no network traffic, no behavior change.
import * as Sentry from "@sentry/nextjs";

const dsn = process.env.SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    // Conservative sampling: capture all errors, 10% of transactions.
    // (The v11 SDK attaches no default PII; there is no opt-in here.)
    tracesSampleRate: 0.1,
  });
}
