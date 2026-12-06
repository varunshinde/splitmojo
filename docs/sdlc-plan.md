# SplitMojo — SDLC & Environment Strategy

*How SplitMojo should be built, tested, and released, modeled on enterprise
practice and scaled to a one-developer + AI-agent team.
Prepared Dec 5, 2026.*

---

## 1. Honest assessment: where SplitMojo stands today

| SDLC discipline | Enterprise standard | SplitMojo today | Risk |
|---|---|---|---|
| Environment separation | Dev / Test / Stage / Prod, isolated data | One database. Tests run against production | Test data in prod (happened Dec 5: feedback rows, 282 residue users) |
| Test execution | Full suite in CI on every change | GitHub CI runs with a dummy DB URL; DB suites silently skip. Full suite only runs manually, against prod | Regressions can merge green |
| Schema change | Versioned migrations, reviewed, applied by pipeline | No migration files; DDL applied by hand as DB owner | No audit trail, no rollback, stage/prod drift |
| Deployment | Promote the same artifact stage → prod, with approval gate | Push to `main` deploys straight to production | Every merge is an unreviewed prod release |
| Rollback | One-click redeploy of last good build; DB rollback plan | Redeploy exists in Vercel (unused); DB changes irreversible | A bad schema change has no way back |
| Test data | Synthetic factories + teardown; prod data never used in tests | Tests create real-shaped data in prod and rely on teardown order | Residue whenever teardown order is wrong |
| Observability | Uptime, error tracking, alerting | None wired; failures found by the owner clicking around | Silent breakage |
| Access control | Branch protection, required checks, least privilege | Branch protection setup started Nov 27, never confirmed; pushes go direct to `main` | Unreviewed code can reach prod |
| Release management | Versioning, changelog, feature flags for risky changes | Feature-flag manager exists in admin (unused for releases); no versions/changelog | Risky features are all-or-nothing |

The app itself is in good shape (201 tests, audit log, rate limits, security
headers). The gap is entirely in the *process around* the app.

---

## 2. Target environments

Five environments, each with its own data. This is the single most important
change: **code is promoted between environments; data never flows down from
production except as an anonymized schema copy, and never flows up at all.**

| Env | Purpose | Compute | Database | Data |
|---|---|---|---|---|
| **Local dev** | Building features | `npm run dev` / Docker | Neon branch `dev` (persistent) or local Docker Postgres | Synthetic seed |
| **CI test** | Verify every push/PR | GitHub Actions | **Ephemeral Neon branch per run**, created from `main` schema, deleted after | Test factories create + destroy their own rows |
| **Preview** | Human review of a PR | Vercel preview deployment (per PR, automatic) | Neon branch auto-created per preview (Neon–Vercel integration) | Synthetic seed |
| **Staging** | Pre-prod rehearsal: migrations, cron, email, third-party flows | Vercel project `splitmojo-staging` (or a staging domain on the same project) | Neon branch `staging` (long-lived, reset weekly from schema) | Synthetic seed resembling prod shape; test mailboxes only |
| **Production** | Real users | Vercel prod, splitmojo.com | Neon `production` branch | Real data. **No test ever connects here.** |

Key mechanics:

- **Neon branching** is copy-on-write: a branch is instant and cheap, and
  starts as a snapshot. CI branches inherit the *schema*, tests create their
  own data, branch is deleted at job end. Residue becomes impossible to
  matter.
- **Secrets per env**: `DATABASE_URL`, `RESEND_FROM`, `CRON_SECRET` etc. are
  set per environment in Vercel/GitHub — staging uses a Resend *test* setup
  and `+staging` mailboxes so no real user ever gets a staging email.
- **Config parity**: staging runs the same build artifact as prod. The only
  differences are env vars. (12-factor config parity — this is what makes
  "worked on staging" mean something.)

---

## 3. Schema changes: adopt real migrations

Today's hand-applied DDL is the biggest enterprise red flag. Replace it with:

1. `prisma migrate dev` locally → generates a versioned SQL migration in
   `prisma/migrations/`, committed with the feature.
2. CI applies migrations to the ephemeral branch and runs the suite —
   a migration that breaks the app fails the PR.
3. Staging deploy applies migrations to `staging` first ("migration
   rehearsal"). Expand/contract pattern for risky changes: add new column →
   deploy code that tolerates both → backfill → drop old column in a later
   release. Never a destructive migration in the same release that needs it.
4. Prod deploy applies the same migration files via `prisma migrate deploy`.
   Neon point-in-time restore (and a pre-migration branch snapshot) is the
   rollback path.

From adoption day forward, nobody — human or agent — runs DDL by hand.

---

## 4. The pipeline (quality gates)

Every change flows through the same gates; a red gate stops promotion.

```
commit → PR
  ├─ Gate 1: lint, typecheck, unit tests (no DB)              [CI, ~1 min]
  ├─ Gate 2: integration suite vs ephemeral Neon branch      [CI]
  ├─ Gate 3: production build                                [CI]
  └─ Gate 4: preview deployment + smoke tests on preview URL [CI + Vercel]
merge to main (requires Gates 1–4 green + branch protection)
  ├─ Gate 5: deploy to staging; full suite + migration rehearsal
  ├─ Gate 6: production smoke suite against staging
  └─ Gate 7: MANUAL APPROVAL → promote same build to prod
post-deploy
  ├─ Gate 8: prod smoke checks (read-only) + error-rate watch, 30 min
  └─ failure → one-click rollback to previous Vercel deployment
```

- **Branch protection on `main`** (already half-set-up): require the CI
  checks, no direct pushes. Agents open PRs like everyone else.
- **GitHub Environments**: `production` environment with a required-reviewer
  approval = Gate 7. This replaces today's "push and it's live."
- **Feature flags** (the admin flag manager already built) gate anything
  user-facing and risky: ship dark, enable for the admin account first,
  then everyone. This is the enterprise canary substitute at this scale.

---

## 5. Test strategy

- **Pyramid**: many unit tests (split math, parsers), a solid integration
  layer (server actions vs a real DB — the current 201), a thin e2e layer
  (Playwright smoke: signup → login → create group → add expense → settle)
  that runs against preview/staging, never prod.
- **Test data**: factories with namespaced synthetic identities
  (`*@test.splitmojo.local`), created per test file and destroyed in
  teardown *in dependency order*. On ephemeral branches teardown is a
  safety net, not the only defense — defense in depth.
- **Contract checks** for the integrations that have bitten us: Resend
  (email actually accepted), Vercel cron (cleanup endpoint auth), Neon.
- **Nightly regression**: the full suite + e2e runs on a schedule against
  staging, so time bombs (date logic, dependency drift, Dependabot bumps)
  surface before a release does.
- **Flaky-test policy**: a test that fails intermittently is quarantined
  (marked, tracked in an issue, excluded from gates) within one day — a
  suite people ignore is worse than no suite.

---

## 6. The failure loop (how fixes happen without the owner babysitting)

1. Any red gate or nightly failure auto-creates a GitHub issue with the
   run link, failing test names, and log excerpt (GitHub Actions can do
   this natively).
2. A daily agent check (this chat, ~9 AM MT) reads open `ci-failure`
   issues and the Actions tab:
   - Reproduces the failure locally against a Neon test branch.
   - Fixes on a branch, opens a PR, links the issue.
   - PR green → ready for the owner's one-tap merge (or auto-merge for
     test-only fixes, if the owner enables that rule).
   - Can't fix → the issue gets a diagnosis comment; owner hears about it
     once, with the evidence.
3. Weekly: a short health digest — runs green/red, flaky tests, slowest
   tests, residue check (test-branch size), staging reset.

The owner only ever touches: PR approvals, the prod promotion gate, and
the two console setups in §8.

---

## 7. Observability & operations

- **Uptime/smoke monitor**: read-only checks every 15 min (home, login,
  `/api/version`, cron endpoint auth) with an alert to this chat on
  failure. No writes, no synthetic users in prod.
- **Error tracking**: Sentry (free tier) wired into the Next.js app;
  release-tagged so a bad deploy is visible in minutes.
- **Logs**: Vercel logs for requests; the existing AdminAuditLog already
  covers admin actions.
- **Backups**: Neon point-in-time restore window verified monthly; a
  monthly logical export stored outside Neon.
- **Incident habit**: any prod incident gets a 5-line postmortem in the
  repo (what, impact, root cause, fix, prevention) — the Dec 5 test-data
  incident is the first entry.

---

## 8. Adoption roadmap (scaled to this team)

**Phase 0 — stop the bleeding (this week, ~1 hour of owner console time)**
1. Create Neon branches: `dev`, `staging`. Turn on the Neon–Vercel
   preview-branch integration.
2. Add GitHub secret `DATABASE_URL_TEST`; point local + CI test runs at
   test branches. **Tests stop touching prod immediately.**
3. Finish branch protection on `main` (required checks from Nov 27).
4. Owner steps: Neon branch creation; GitHub secret; upload updated
   `ci.yml` (agents can't push workflow files — GitHub restriction).

**Phase 1 — pipeline (following week)**
5. Adopt Prisma migrations; backfill a baseline migration for the
   current schema.
6. Staging environment live (domain `staging.splitmojo.com`), deploy-
   on-merge to staging, manual prod promotion via GitHub Environments.
7. Nightly regression schedule in CI; auto-issue on failure; daily
   agent failure-watch starts.

**Phase 2 — hardening (when it earns its keep)**
8. Playwright e2e smoke suite on preview + staging.
9. Sentry + uptime monitor + weekly health digest.
10. Feature-flag-first release habit for user-facing changes.

**Deliberately NOT now** (enterprise staples that don't fit this scale):
Kubernetes, microservices, multi-region, a dedicated QA team, trunk-based
dev with 50 engineers' worth of tooling. Revisit triggers: >1,000 users,
a second developer, or revenue depending on uptime.

---

## 9. Cost

- Neon branches: copy-on-write storage only; ephemeral CI branches cost
  cents per run. `staging` + `dev` branches are small at current data size.
- Vercel: preview deployments included; a second project for staging is
  free on the same plan (build minutes are the only real meter).
- GitHub Actions: current usage is far inside the free tier for a public
  repo (unlimited) — the repo is public, so Actions minutes are free.
- Sentry free tier is sufficient at this scale.

**Net: the whole design runs at ~$0 incremental** because the repo is
public and Neon's branching is copy-on-write. What it costs is setup
time — roughly one focused session — and the discipline to keep prod
sacred afterwards.
