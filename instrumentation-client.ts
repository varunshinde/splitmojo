// Sentry client-side (browser) initialization.
//
// Error tracking is opt-in: without a NEXT_PUBLIC_SENTRY_DSN in the
// environment this file does nothing — no init, no network traffic,
// no behavior change. No session replay is enabled.
import * as Sentry from "@sentry/nextjs";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    // Conservative sampling: capture all errors, 10% of transactions.
    // (The v11 SDK attaches no default PII; there is no opt-in here.)
    tracesSampleRate: 0.1,
  });
}

// App Router navigation instrumentation. The SDK handler is inert when
// no client has been initialized (i.e. when no DSN is set).
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
