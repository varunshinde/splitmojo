<div align="center">

<img src="assets/logo-mark.svg" alt="SplitMojo logo" width="112" />

# SplitMojo

**Split expenses with friends and groups — without the awkward math.**

An open-source expense splitter with real accounts, groups, receipts, and settle-up.
No ads, no daily limits, no premium paywall on the basics.

[Live app](https://splitmojo.com) · [Features](#-features) · [Quick start](#-quick-start) · [Security](#-security) · [Architecture](#-architecture)

</div>

> 💰 **Money is always integer cents** — no floats for money or exchange rates anywhere in the core math (`lib/splits.ts`, `lib/debt.ts`, `lib/balances.ts`).

---

## ✨ Features

- **Groups & friends** — roommates, trips, teams, family. Add friends by email and start splitting with them right away — no waiting for them to accept the request (they can accept whenever, and declining never erases expenses already recorded; a pending friend can share and pay, but is never offered as payer from outside the split). Invite people to groups before they even sign up — their share is waiting when they join. Friend requests reach existing users by email and surface on their dashboard — no push-notification infrastructure, just one query at page load.
- **Feedback built in** — a Feedback link in the nav: tell us about a bug or an idea in up to 1,000 characters; it lands in the admin inbox.
- **Everyone on an expense can edit it** — whoever paid, shares it, or added it can fix a typo, change the amount, re-split it in one tap via the pencil button on any expense row (dashboard, activity, group, friend), or from the receipt page. Items, tax, tip, fees, split mode and final total all edit on that one surface, with a live per-person delta preview before saving — including adding a tip after the expense was saved, even once settlements exist (participants are notified; settled amounts are never rewritten). Every change is recorded with who made it and what it touched, shown as the expense's History; two people editing at once never overwrite each other. Receipt photos can be added or replaced later by any of them. Rows also carry an **Add tip** link, so a manual expense needs no receipt photo to add tip later; if a tip is already included, you must explicitly choose **Add more tip** or **Replace tip**.
- **Move an expense** — an expense outside groups can move into one of your groups, or from one friend to another, whoever on it asks: its amount, shares, items, receipts and history move with it, so nobody's total changes, only where it counts. Everyone on the expense has to be in the group first, and the website and app say who is missing. Another currency keeps its amount and counts at its worth in the group. Payments already recorded outside groups stay where they are.
- **Always current** — when a new version deploys, anyone with the site open gets a small "new version available" banner with a reload button (a tiny version check every few minutes — no sockets, no push service).
- **Splits that fit the bill** — Items, Equal, Exact, Percent, or Shares (weights — a couple counts as 2, rent by nights stayed), always visible in every add/edit form including right after a scan (switching modes preserves items, assignments, charges and each mode's inputs). A bill is a composition — items subtotal + tax + fees − discounts + tip = final total — and tax/tip/fees/discounts follow the chosen split basis by default: proportional to what each person ordered in Items mode, to share weights in Shares, equally in Equal, by percentage in Percent, and in exact proportion in Exact (exact amounts stay authoritative), with a per-charge override (equal / by items / by shares / only selected people) when a charge should not follow the basis. Tip presets (15/18/20/25%, custom percent or amount) default to the pre-tax subtotal and update the final total for you. Available in in 50 currencies (USD, EUR, GBP, INR, JPY, AUD, CAD, AED and 42 more — each with its symbol and correct decimal places: yen/won are whole units, Kuwaiti dinar goes to three places) chosen with a searchable picker (code, name, or symbol). People are chosen with one searchable multi-select picker (dropdown on desktop, bottom sheet on phones) with live per-person share previews.
- **Simplify debts** — a web of IOUs collapses into the fewest possible payments, per group or per friend.
- **Settle up you can trust** — one clear screen per person and scope (who pays whom, exact amount, what a partial payment leaves). Group settlement is its own scope: a group can reach "All settled" without touching outside-group balances, the settle screen offers this-group-only vs outside-groups vs everything (with the split across scopes spelled out before recording), and a recorded payment only counts once the other side confirms it. Nobody rewrites the ledger alone. Optionally, save your Venmo, Cash App, PayPal.me, or Zelle handle in Settings: when someone owes you, their settle screen offers a secondary button that opens that app with the amount prefilled (Zelle is copy-the-details, since it has no payment link) — shown only where the provider operates for the viewer's country, never instead of recording and confirming here. SplitMojo never sends the payment.
- **Receipt scanning built in** — the Scan / Add action pair sits right under the coin on the dashboard, group, and friend pages (scan lands in the form with that group or friend preselected), and Add → Scan receipt works from anywhere — the camera opens straight away; free, on-device OCR reads the total, merchant, date, and line items and prefills the expense with the photo attached (the photo never leaves the browser for scanning). Each line lands as an editable item row and the footer lands as composition lines (subtotal, tax, fees/service charges, discounts, tip — a suggested-tip table is never read as tip, and auto-gratuity is a fee, not tip). Assign items to whoever had them and tax/tip follow what each person ordered. Scanned before the tip was known? Add the tip by preset, or scan the signed card slip as a second photo: SplitMojo proposes the slip's tip and final total for confirmation (warning on double tip, auto-gratuity already included, a duplicate photo, a lower total, or a very large tip) and keeps both photos, labeled itemized receipt and signed slip.
- **Insights, not just totals** — a calm dashboard (the Split Coin hero — the logo split teal/orange in proportion to what you're owed vs what you owe, net in the center — a short settle list, plain balance rows) and a dedicated Insights page with one lens (7D / 30D / month stepper / 6M / All, plus a searchable Spent-with filter for a person or group) driving every figure: your-share hero with previous-period delta and daily average, a rich categorical-color category donut (color follows the category, teal/orange keep their owed/owe meaning on balance surfaces; small center shows the period total, or the tapped category with amount and percent while its slice pops and the rest dim) whose slices and legend rows (including an expandable Other) filter the expense list directly beneath it in place, gradient story cards, over-time bars with the previous period as dashed outlines, who covered your share, and a daily spending-rhythm heatmap whose tapped day shows its expenses in a panel beside the heatmap on desktop and directly beneath it on mobile, without scrolling the page. A partial current month compares against the same elapsed days of the previous month, displayed category percents always sum to 100 and the legend, donut centre, and story cards quote the identical percent for a category, expense lists expand in place (Top can swap to the full period list), and when a period includes other-currency expenses the header says they were converted at approximate built-in rates. Every section reconciles to the same filtered total. Expense dates are timezone-free calendar dates that never shift by viewer; "today", "this month", elapsed-day comparisons, and the rhythm heatmap follow the viewer's local calendar (browser IANA time zone, no stored offset), and instant timestamps (settlements, activity, joined/voided) display in the viewer's zone. The coin theme runs through every page — mini coins on the friends list and group members, a pair coin on each friend page, and the add-expense amount splitting into participant slices live; every coin's center pill keeps the exact amount on one line, stepping its type down at large balances so the pill never wraps or swallows the coin. Compact displays (coin pills, member coin labels, mini-coin and balance rows) show disambiguated currency symbols ($, €, £, ₹, JP¥, CA$ — every symbol means exactly one currency); ISO codes stay in pickers, forms, conversion disclosure, confirmations, and screen-reader labels. Group spending sits below the group expense list.
- **28 categories with icons** — groceries, rent, utilities, flights, hotels, pets, subscriptions… so insights actually mean something.
- **Try before you sign up** — the homepage has a fully interactive demo (seeded group, working expenses, balances, settle-up, charts, and receipt splitting). Demo data never leaves the tab.
- **Light, dark, or system** — a Light/Dark/System appearance toggle (sun/moon/half-circle icons in the public header, the signed-in desktop header, and the phone account menu, words in Settings, defaulting to your device; one choice carries from the landing page into the app and back out on logout) flips the whole app to a near-black blue-gray theme; the Split Coin keeps its exact teal/orange and its S-gap matches the surface behind it.
- **Search, activity & export** — global search from anywhere (header pill or ⌘K/Ctrl+K) across your friends, groups, and expenses, with grouped results and contextual actions; expense rows are labeled as edit actions and show your exact share over the labeled total, recent searches sit above the Add expense / Scan receipt actions instead of replacing them, multi-word queries match every word in any order, and capped sections say "showing first N" instead of silently dropping matches. A full activity feed: your expenses and payments, and everything in your groups, including edits, moves, photos, deletions and who joined (latest 100 entries with a load-older control, amounts labeled expense total vs settlement with your share on each expense row, and row titles linking to the expense or ledger). A group's Activity tab is exactly the part of that feed that belongs to the group; Settings feedback appears inside the card you submitted, and payment-handle errors name the field without losing what you typed; and a complete JSON export of your data, any time.

---

## 🚀 Quick start

### Option A — Docker Compose (app + database)

```bash
cp .env.example .env
docker compose up --build
# → http://localhost:3000  (compose pushes the schema, seeds reference data, starts the app)
```

### Option B — Local

```bash
cp .env.example .env          # point DATABASE_URL at your Postgres
docker compose up db -d       # just Postgres — or use your own / a Neon database
npm install
npx prisma generate
npx prisma db push            # or: npx prisma migrate dev
npm run db:seed               # reference data only: currency rates + feature flags
npm run dev                   # → http://localhost:3000
```

Then **sign up** — you'll get an emailed setup link to choose your password.

> 📧 **Email in development:** with no `RESEND_API_KEY` set, setup / verification / reset
> emails (including the links) are logged to the server console instead of sent.

---

## 🧱 Tech stack

| Layer | Choice |
|---|---|
| Framework | **Next.js 16** (App Router) + **React 19** + **TypeScript** |
| Styling | **Tailwind CSS v4**, hand-written shadcn-style primitives, **Recharts** |
| Database | **PostgreSQL** via **Prisma 7** (Neon in production) |
| Auth | Custom — bcrypt (cost 12), DB-backed sessions, emailed sign-in codes for new devices, Resend for mail |
| Receipts | **Vercel Blob** (production) · local filesystem (dev); **Tesseract.js** OCR runs in the browser |
| Hosting | **Vercel** + **Neon** Postgres |
| Tests | **Vitest** — 152 tests, including DB-backed two-user authorization (IDOR) suites |

**Design system:** brand teal `#1CC29F` · "you owe" orange `#FF652F` · ink `#2E2E2E` ·
white cards on `#F7F7F7` · initial avatars with a deterministic color palette.

---

## 🏗 Architecture

```
app/            Routes (App Router) — pages + server actions
  auth-actions.ts   signup · login · device verification · logout · password reset
  actions.ts        expenses · settlements · groups · friends · receipts · items
  api/export/       session-scoped JSON export
  api/receipts/     receipt file serving (participants only)
  api/v1/           mobile API (auth · profile · bootstrap · friends · groups · expenses · settlements · receipts · insights · search · activity · push · settings · export)
components/     UI primitives, charts, demo playground, receipt scanner, forms
lib/
  auth.ts           session lifecycle (create / resolve / revoke, cookie + bearer)
  api-v1.ts         mobile API helpers: error shape, bearer resolver, bootstrap payload
  api-v1-social.ts  mobile API friends + groups service (mirrors web action rules)
  api-v1-ledger.ts  mobile expenses · items · settlements · receipts (web guard order)
  api-v1-account.ts mobile insights · search · activity · push registration · profile/settings · trusted devices · export · signup/reset/change-password
  activity-feed.ts  the one activity feed: yours, and a group's as its part of it (web + mobile)
  expense-move.ts   moving an expense into a group or between friends (web + mobile)
  settle-ledger.ts  who may settle, balances between two people, pay-in currency (web + mobile)
  data.ts           every query scoped to the session user — the IDOR boundary
  notifications.ts  push: queue, sending rules at send time, security alerts
  notification-rules.ts  what each push says and when it may go (pure)
  push.ts           Expo push service client (no SDK)
  splits.ts         split math (equal / exact / percentage / itemized), integer cents
  debt.ts           balances + debt simplification
  categories.ts     the curated category list
  ocr-parse.ts      receipt-text → line items (pure, unit-tested)
  ratelimit.ts      login lockout · signup + email-send throttles
  mail.ts           Resend REST client (no SDK)
  storage.ts        StorageProvider: Vercel Blob / local filesystem
prisma/         Schema + seed (reference data only — no demo users)
tests/          Unit + DB-backed suites (auth, friends, IDOR, settlements, items, OCR parsing)
```

### How the core flows work

**Auth.** Signup is passwordless: enter your email, get a setup link, choose a password.
Login is email + password; signing in from a **new device** also requires a one-time code
emailed to you (10-minute expiry, attempt-capped). "Trust this device" skips the code for
90 days via a random token cookie — one token per account, so several accounts can share
a browser without un-trusting each other. Sessions are hashed tokens in an `httpOnly` cookie;
logout deletes the session server-side, and a password change or reset revokes **all**
sessions and un-trusts every device.

**Performance.** Hot pages dedupe session and friendship lookups per request
(React `cache()`), select only the public user fields they render (never
credential or geo columns), fetch pickers from lean group summaries, and bound
the activity feed to the newest 100 records per source. Money data is never
cached across requests or users; balances always derive from the full ledger.
`DATABASE_URL` should be the pooled Neon connection string in production.

**Friends & groups.** Friend requests need the other person's consent — no silent adds.
Group membership is by invitation, but nobody has to wait for an answer: someone
invited can be put on the group's expenses straight away, clearly marked as invited,
and the group's balances count them. They see only the invitation until they accept;
then those expenses and the balance are theirs. If they decline, they never see them,
and the group keeps the expense until someone edits them off it. A payment with them
can be recorded once they join. The rules live in `lib/expense-access.ts`. People without accounts exist as placeholders and claim their
history when they sign up with that email. Inviting someone who has no account yet
emails them a setup link (24 hours, single-use, one live link per account — a newer
link invalidates the older ones); setting their password claims the placeholder with
the request or invitation already waiting. Inviting someone who is already a member
says so plainly and sends nothing; a mistyped invite email stays in the field to
correct. A brand-new group with only pending invitations leads with invite/waiting
guidance instead of settle machinery, and invited people are shown by email only
until they accept.

**Balances & settling.** Balances are scoped: outside-groups balances are pairwise, and
each group is a clearing pool whose simplest-plan transfers are the in-group figures —
so a settled group leaves no phantom pairwise demand, and friend/dashboard totals are
the sum of scopes. A settlement starts as *pending* and moves the balance only when the
counterparty confirms; voiding a confirmed payment needs the other side's agreement too.
Settlement rows always show their amount, and destructive taps (rejecting a settlement,
removing or blocking a friend, deleting an expense, leaving a group) ask for confirmation
first, naming who and how much. Delete expense is available on the edit page and on
friend, group, and receipt surfaces; a deleted expense disappears from normal expense
lists and search, stops counting toward balances, and is recorded in Activity, from
where its payer or whoever deleted it can restore it (a removed receipt file does not
come back), and pending payments are called out as not yet counted wherever a
settle plan is shown. Recording a settlement always lands with a notice naming the
pending-confirmation step, and amounts render with thousands separators everywhere.
Opt-in live currency conversion (Settings, off by default) adds a pay-in currency
choice on the settle screen: where the ECB publishes a reference rate the equivalent
is shown at the day's rate (via Frankfurter); currencies the ECB does not cover use
the built-in estimate, labeled approximate — never presented as live. Both amounts
are recorded, and the balance still clears exactly in its own currency.
The friend-page coin legend names confirmed settlements alongside the covered-for
totals, so its arithmetic always reconciles with the headline balance.

**Receipts & OCR.** Upload receipt photos (magic-byte validated, quota-capped, visible
to the people on the expense only, and any of them can add or replace one;
each photo counts against the storage of whoever added it). An expense can hold
several attachments with roles — the itemized receipt and the signed slip side by side;
replacing one never deletes the other, and deleting the expense removes all of them.
OCR runs **on the device** (Tesseract.js WASM) and proposes the whole bill composition:
items, subtotal, tax, fees/service charges (auto-gratuity is a fee), discounts, tip and
final total — nothing is saved until you review and confirm it. The confirmed final
total is canonical; any gap between composition and total is an explicit unaccounted
difference with one-tap resolutions (update the total, add a discount, keep the
difference), never an exceed-total dead end. Itemization assigns each line to any
subset of participants; applying it recomposes the splits with tax/tip proportional to
what each person ordered. Expenses saved before composition existed keep their old
equal-remainder balances exactly — the remainder becomes one explicit legacy charge,
and proportional allocation applies only to new expenses and explicit re-splits.
Adding tip later (Add tip link on expense rows, receipt page, or edit
surface; no photo required) is open to everyone on
the expense and recomposes in one audited,
idempotent, version-guarded edit with a per-person delta preview and participant
notification, settlements or not. The custom tip amount field is visible before
any preset is chosen. If a tip already exists, the form is hidden behind an
explicit add-more-or-replace choice so tip is never counted twice by accident.
An unexplained difference offers plain choices — add it to tip, add it to tax,
update the total, add a discount, or keep the difference — and each charge's
allocation override stays collapsed under “Who pays this?”.

---

## 🔐 Security

Security is a design priority — this app is built to be safe on the public internet.
The full model lives in [SECURITY.md](SECURITY.md); the short version:

| Area | What's enforced |
|---|---|
| **Passwords** | bcrypt cost **12**, minimum length **10**; hashes never logged, returned, or exported |
| **Sessions** | Hashed tokens at rest, `httpOnly` + `Secure` + `SameSite=Lax`, idle + absolute expiry, revocation on password change/reset |
| **Device verification** | Emailed one-time codes for new devices/locations; random-token trusted devices (90-day sliding expiry) |
| **Throttling** | Login lockout per account+IP plus a per-email backstop; code attempts claimed atomically; signup and email sends rate-limited per email and per IP |
| **No enumeration** | Login, signup, resend, and reset responses never reveal whether an account exists |
| **Authorization (IDOR)** | Every read/write is scoped to the session user in `lib/data.ts`; non-members get **404**; covered by two-user DB tests |
| **Settlements** | Two-step record → confirm; voids of confirmed payments need counterparty agreement; every transition is an atomic conditional update, so concurrent confirm/reject/cancel has exactly one winner |
| **Blocks** | A block is a mutual boundary in groups too: a third party cannot invite a blocked person into the blocker's group (the invitation is silently suppressed, never revealed), acceptance re-checks, and new charges or settlement claims directly across a block are refused; history and pre-existing balances stand |
| **Account mail** | Reset/verification links are minted by a server-only helper that sends only to the account's own stored email — never to a caller-chosen address; suspended accounts' live sessions stop authenticating immediately |
| **Activity privacy** | Feeds store structured references, never names — a deleted user's history reads "Deleted user" everywhere |
| **Headers** | Per-request nonce CSP (`strict-dynamic`, no `unsafe-inline` for scripts in production), HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options: DENY` |
| **Database** | The app connects as a **limited-privilege role** (row CRUD only — no DDL, no DROP); the owner credential is not in the app's environment |

<details>
<summary><b>Production email requirement</b></summary>

Mail is sent via Resend. The default test sender (`onboarding@resend.dev`) only delivers
to the Resend account owner's own inbox — for real users, verify a sending domain in
Resend and set `RESEND_FROM` to an address on it. Without `RESEND_API_KEY`, production
signup honestly reports that email is unavailable instead of faking success.
</details>

---

## 🗺 Routes

| Route | What |
|---|---|
| `/` | Marketing homepage + interactive demo → redirects to `/dashboard` when logged in |
| `/signup` · `/login` | Passwordless signup (setup link) · login (+ resend verification); errors keep the typed name/email (short-lived httpOnly cookie, never the URL or password) |
| `/verify-device` | One-time code step for new devices/locations |
| `/verify-email?token=…` | Consumes a setup/verification token |
| `/forgot-password` · `/reset-password?token=…` | Password reset via emailed single-use link |
| `/logged-out` | Branded sign-out confirmation |
| `/dashboard` | Split Coin balance hero (teal/orange proportion, net pill), needs-attention settle rows, clean balance and group rows, slim mobile-only Insights doorway (sidebar links Insights on desktop) |
| `/insights` | Your share by lens (month stepper + 7D/30D/6M/All + Spent with): hero vs previous period (elapsed-day comparison for a partial month; an empty comparison window means no delta dressed as growth and legend sublines show counts only — new means first seen this period; an empty period names the last active month with a link to it), interactive category coin + legend filtering the expense list in place, story cards, over-time bars, spending rhythm, who covered it |
| `/friends` · `/friends/[id]` | Friends with mini balance coins (absolute log tilt: bigger balance, bigger tilt, same on every page; email-only invitees shown by email once); per-friend pair coin + balance in plain words (invited placeholders shown by email once, then they/them), story timeline with signed effect + running balance per entry (foreign-currency rows show the original-currency share and its estimated converted value; third-party-paid group rows read group only and say why the pair balance does not move), settle up |
| `/expenses/new` | Add expense: group **or** friends, participant picker, payer, category, split mode with live segmented-coin preview; scan-first receipt capture prefills it; currency defaults to the group's base currency in group context and to your default currency with friends (always changeable in the picker); missing-field and validation reasons sit at their field or under Save, future dates are blocked in the form, and a solo expense says so before and after saving |
| `/settle` | Settle up by scope: chooser rows are labeled per scope with pending-payment notes; preselected via `?person=` (incl. group context) with a scope selector (this group / outside groups / everything with allocation preview) — editable amount, exact/partial/overpay copy, optional pay-in currency conversion, counterparty confirms each recorded payment; a stale person or group settle link explains itself instead of silently changing scope, and a settled origin group reframes the heading to the person being paid |
| `/activity` | Your feed: expenses, payments, and everything in your groups |
| `/groups` · `/groups/[id]?tab=…` | Groups; tabs: Balances (group coin, everyone's mini coins, Settle this group; invite-first state until the group has activity) · Expenses (list, add form, group spending below — month axis starts at first spending, viewer reads "You") · Members · Activity (this group's part of your feed). Unknown tab values fall back to Balances; unknown/non-member groups show the branded not-found page (streamed shell, so HTTP 200) |
| `/search` | Redirects to `/dashboard` — search is the header pill / ⌘K overlay over every page (friends, groups, expenses, actions; scoped to your own data) |
| `/settings` | Profile, change password, trusted devices, default split (one per scope, removable), storage, JSON export, delete account |
| `/receipts/[id]` | Receipt view, OCR scan, itemization (param = expense id; participants only) |
| `/api/export` | Download your data as JSON (session only, password hashes stripped) |
| `POST /api/v1/auth/login` · `POST /api/v1/auth/logout` | Mobile sign-in/out (bearer token; same lockout, verification, and device-code rules as web login) |
| `POST /api/v1/auth/verify-device` | Finish a new-device sign-in with the emailed 6-digit code (single-use, attempt-capped; mints session + trusted-device token) |
| `GET /api/v1/me` · `GET /api/v1/bootstrap` | Mobile profile · one-round-trip launch payload (totals, friends, groups, pending, needs-attention) |
| `GET/POST /api/v1/friends` · `GET /api/v1/friends/:id` | Friend list with nets · add by email (non-revealing response) · friend story timeline with running balance (cursor-paginated) |
| `POST /api/v1/friends/:id/accept` · `decline` · `cancel` · `remove` · `block` | Friend-request and friendship actions, same guards as web; expenses and balances always stand |
| `GET/POST /api/v1/groups` · `GET /api/v1/groups/:id` | Group list with nets · create with invites · group detail (member nets, settle plan, recorded payments, pending invitations, expense ledger) |
| `POST /api/v1/groups/:id/members` · `accept-invite` · `decline-invite` · `leave` | Invite by email or user id · accept/decline invitations (declines are remembered) · leave at any balance, history preserved |
| `POST /api/v1/expenses` · `POST /api/v1/groups/[id]/expenses` · `GET/PATCH /api/v1/expenses/[id]` · `POST /api/v1/expenses/[id]/add-tip` · `POST /api/v1/expenses/[id]/recompose` | Mobile expense create (all split modes, optionally with receipt `items` and `splitByItems`, or composition `splitMode` + `charges`, in the same write; optional `Idempotency-Key` header) · detail (additive `splitMode`/`charges`/`receipts`/breakdowns) · edit/recompose · add tip after save · delete/restore (soft delete hidden from normal lists/search; detail carries `deleted` plus legacy `voided`/`state`) · items + itemization · receipt upload with role |
| `GET/POST /api/v1/expenses/[id]/move` | Where an expense outside groups can go (groups with who is missing, friends) · move it into a group (`groupId`) or from one friend to another (`fromUserId`, `toUserId`) |
| `POST /api/v1/settlements` · `GET /api/v1/settlements/[id]` · `…/confirm · reject · void · confirm-void · reject-void` | Mobile settlements with the same pending-confirmation lifecycle as web (optional `Idempotency-Key` header on create) |
| `GET /api/v1/settle/:personId` · `…/preview` | Every open balance with one person, each in the currency it settles in, plus the total across all of them · what a payment would record, before recording it |
| `GET /api/v1/receipts/[id]` | Mobile receipt bytes (bearer auth, participants only, stored location never exposed) |
| `POST /api/v1/auth/signup` · `verify-email` · `forgot-password` · `reset-password` | Mobile account setup and recovery, same non-revealing responses and single-use tokens as web |
| `GET /api/v1/insights?period=` · `GET /api/v1/search?q=` | Spending insights (this-month · last-month · 6-months; send `X-Time-Zone: <IANA zone>` so "this month" is the device-local month, UTC otherwise; response echoes `timeZone`/`today`) · global search over the viewer's own data |
| `GET /api/v1/insights/explorer?period=&month=&with=` | Everything the web Insights page shows, from the same code: `period` 7d · 30d · month · 6m · all, `month` YYYY-MM, `with` a value from the returned `spentWithChoices`; also reads `X-Time-Zone` |
| `PATCH /api/v1/me` · `GET/PUT /api/v1/settings/default-split` · `DELETE /api/v1/settings/default-split/:id` · `POST /api/v1/feedback` | Profile + default currency + paying in another currency · default splits (one per scope, PUT replaces) · in-app feedback (web limits) |
| `GET /api/v1/activity?limit=&cursor=&events=all` | Activity feed, newest first, cursor-paginated: own active expenses, expense deletion/restore records, settlements, friend-request declines; with `events=all` also edits, moves, photos, members, and everything in the caller's groups |
| `GET /api/v1/groups/:id/activity?limit=&cursor=` | One group's part of that full feed (members only) |
| `POST /api/v1/auth/change-password` | Change password with the current one; other sessions revoked, trusted devices removed, calling session stays alive |
| `GET /api/v1/trusted-devices` · `DELETE /api/v1/trusted-devices/:id` | Own trusted devices (optional `X-Device-Token` header flags the current one) · forget one device |
| `DELETE /api/v1/me` | Delete the signed-in account. Body `{ currentPassword }`; same password re-check, throttle and tombstoning as web Settings (403 `current_password_wrong`, 429 `too_many_attempts`) |
| `POST/DELETE /api/v1/push-tokens` | Push device registration (idempotent, reassignment-safe, capped). Send `X-Time-Zone` so quiet hours follow the phone |
| `GET/PATCH /api/v1/notification-settings` | Which pushes the user wants: `friends`, `payments`, `expenses`, `monthly`; plus `mutedGroupIds` and `available` (false while sending is off) |
| `PUT /api/v1/groups/:id/notifications` | Mute or unmute one group (`{ "muted": true }`); payments to confirm still come through |
| `GET /api/v1/export` | JSON export of the signed-in user's data (bearer auth) |

**Mobile API v1.** The native app talks to a versioned JSON API. Login mirrors the web
flow exactly — same throttles and lockout, same unverified/suspended handling, same
new-device gate: an unrecognized device gets no token, only a structured
`device_challenge_required` response while a 6-digit code is emailed. A recognized
trusted-device token (kept by the app in platform secure storage) proceeds straight to
a session. `verify-device` completes the challenge with the same single-use code,
attempt cap, alert email, and 90-day sliding device trust as the web flow; there is
no resend endpoint, matching web — logging in again requests a fresh code under the
same send caps. Friends and groups endpoints mirror the web actions' guards and
non-revealing responses (a blocked or already-requested add looks exactly like a
sent request; invited group members see only the invitation until they accept). Session tokens are returned once and stored only as hashes, with the same
30-day absolute / 7-day idle expiry as web sessions. Every amount in a payload is an
**integer number of minor units** in the currency named beside it (cents for USD,
whole yen for JPY, fils for KWD); the bootstrap payload carries the full currency
registry (code, name, symbol, decimals) so clients never assume two decimals, and
every error uses one
shape: `{ error: { code, message } }`. Expense, settlement, and receipt endpoints
mirror the web guard order exactly — participant rules, receipt and
itemization, delete/restore permissions, and the settlement confirmation lifecycle.
Signup collects no password (the emailed setup token sets it at verify-email,
claiming invited placeholders only then), forgot-password always answers
generically, and a reset revokes every session and trusted device — all identical
to web.

**Push notifications.** Built, and **off until `PUSH_SENDING=on`**: while off,
nothing is queued or sent, and `available` is false so the app can hide its
switches. Every event goes through `notify()` in `lib/notifications.ts`, from
the web actions and the mobile API alike.

- **Right away:** friend requests and invitations (and when yours is accepted);
  payments recorded, confirmed, rejected or asked to be voided. A payment still
  unconfirmed after 3 days gets one reminder.
- **Batched:** expense changes in a group wait 30 minutes and arrive as one line
  ("Sam added 3 expenses"). Only the payer and the people in the split hear.
- **Monthly:** how many people you have an open balance with; nothing if settled.
- **Security:** new sign-ins and password changes, always on. A password change
  also sends an email, whether or not push is on, and unregisters every phone.
- **Limits:** never about your own actions, nothing from 10 pm to 8 am local
  time except security, at most 20 a day, nothing from someone you blocked.
  Amounts, emails and expense descriptions never appear in the text.

Queued items go out with the next event anywhere on the site, and with
`/api/cron/notifications` twice a day (Vercel's free plan allows daily jobs
only). Calling that route more often, with `CRON_SECRET`, makes batches prompt.
The privacy policy leaves out the phone apps until they are released. Before
releasing one or switching this on, it must cover the app, push tokens and time
zones, and name Expo and Apple or Google.

**Settling up (client contract).** The app and the website record payments
through the same code (`lib/settle-ledger.ts`), so they can never disagree.

- `GET /api/v1/settle/:personId` returns `scopes` (outside groups and one per
  shared group, nonzero only, each with its own `currency`), `everything`
  (their total in your currency; null with fewer than two), `pending`
  payments not counted yet, and `unsharedGroups` (what is open in a group you
  no longer share, which cannot be settled). Negative = you owe.
- `POST /api/v1/settlements` with `"scope": "everything"` splits one payment
  over the open balances and saves one pending row for each, all or none.
  The response lists them in `settlements`; `settlement` is the first.
- `"paidCurrency": "EUR"` records that the money changed hands in euros. The
  server supplies the rate; `amountCents` stays what clears the balance.
  Needs `liveCurrencyConversion` on in the profile (`PATCH /api/v1/me`),
  otherwise `400 conversion_off`.
- `GET /api/v1/settle/:personId/preview?amountCents=&currency=&youPay=true`
  (plus `scope`, `paidCurrency`) returns the `legs`, what stays open after
  (`remaining`) and the `paid` amount with its rate, source and date.

**Idempotent creates (client contract).** Expense and settlement
creation is safe to retry, so a slow connection or a lost response
never records a duplicate. The website disables Save/Record while a
submit is in flight and gives each form instance one idempotency key
that every retry of that submit reuses. API clients do the same:
send a unique `Idempotency-Key` header (8–128 characters of letters,
digits, `.`, `_`, `:` or `-`; a UUID per user action is ideal) on
`POST /api/v1/expenses`, `POST /api/v1/groups/[id]/expenses`, or
`POST /api/v1/settlements` — the body's `idempotencyKey` field is
accepted too, but sending both with different values is a `400`.
Keys are scoped to the signed-in user and the kind of create. The
first success answers `201` as before; a retry with the same key and
the same payload answers `200` with the original expense/settlement
and an `Idempotency-Replayed: true` header, recording nothing new
(no duplicate items, activity, or notifications). The same key with
a different payload is `409 idempotency_conflict`. A key is only
recorded on success, so fixing a validation error and resubmitting
with the same key is fine. Sending no key keeps the previous
behavior exactly, and legitimately identical expenses under
different keys are always allowed. Keys are remembered for 90 days.

**Bill composition (mobile client contract, #360).** Additive and
backward compatible: legacy clients sending `items` + `splitByItems`
(or `mode` + `participants`) get exactly the previous behavior,
including the equal-remainder itemized split and the
`expense_itemized` refusal for money patches on itemized expenses.
Composition-aware clients send, on create (`POST /api/v1/expenses`,
`POST /api/v1/groups/[id]/expenses`):

```json
{ "description": "Dinner", "amountCents": 12850, "currency": "USD",
  "splitMode": "items",
  "participants": [{ "userId": "…" }, { "userId": "…" }],
  "items": [{ "description": "Steak", "amountCents": 6000,
              "assignedToUserIds": ["…"] }],
  "charges": [
    { "kind": "tax", "amountCents": 850 },
    { "kind": "tip", "amountCents": 2000, "source": "slip" },
    { "kind": "fee", "label": "Delivery", "amountCents": 300,
      "allocation": "equal" },
    { "kind": "discount", "amountCents": -500,
      "allocation": "selected", "selectedUserIds": ["…"] } ] }
```

`splitMode` is `items|equal|exact|percentage|shares`; participant
`value` carries exact cents, integer percent, or share weight (0
allowed when explicit). Charge `kind` is
`tax|tip|fee|discount|unaccounted` with signed `amountCents`
(discounts negative), `allocation` is
`inherit|equal|items|shares|selected` (default `inherit`: follow
the split basis), and `source` is `ocr|manual|slip|inferred|legacy`.
The server computes all splits; clients send intent, never computed
shares. Any gap between items+charges and `amountCents` becomes an
explicit unaccounted charge — warn, don't block. Expense detail
adds `splitMode`, `splitValues`, `version`, `charges[]`,
`receipts[]` (`{ id, role, fileSizeBytes, uploadedAt }`, role
`itemized|signed_slip|other`; `receipt` stays as the primary photo),
`composition { itemsSubtotalCents, chargesTotalCents, totalCents }`,
and per-participant `breakdown { itemsCents, taxCents, tipCents,
feesCents, discountsCents, unaccountedCents }` summing to
`amountOwedCents`. Receipt upload accepts a multipart `role` field;
uploading a signed slip adds it beside the itemized receipt, and
replacing one role leaves the others untouched.
`PATCH /api/v1/expenses/:id` with any of `splitMode`/`charges`/
`items` recomposes instead of refusing. Everyone the
expense involves (payer, participants, `createdById`) may change all
of it, items included; `canEdit` in the detail says so for the caller,
and `history` lists who changed what, newest first. A group's expense
is changed by people in the group (`403 not_a_group_member` after
leaving). Every edit raises `version`; send `baseVersion` and a stale
copy is refused with `409 expense_version_conflict`. Participants may
include people invited to the group, flagged `invited: true`. Two dedicated endpoints:
`POST /api/v1/expenses/:id/add-tip` with `{ "tipCents": 1800 }` or
`{ "tipPercent": 20, "tipBasis": "subtotal" }` (subtotal is the
default basis) raises the total by the tip and returns
`{ expense, deltas[], settlementsAlreadyExist, existingTipCents, tipAction }`.
If a tip already exists, the caller must send
`"tipAction": "additional"` to add more tip or `"tipAction": "replace"`
to replace the existing tip with the sent amount; without it the
request is `409 tip_already_present` and nothing changes (an
idempotent retry of the original add-tip still replays).
`POST /api/v1/expenses/:id/recompose` replaces amount, mode,
participants, items and charges in one operation and returns
`{ expense, deltas[] }`. Both accept `baseVersion` (the detail's
`version`; a stale base is `409 expense_version_conflict`) and an
idempotency key (header or body; a retry replays with
`Idempotency-Replayed: true` and never double-tips). Show the
per-person deltas and the settlements warning before confirming an
add-tip/recompose that changes balances. Mobile parity note: do not
enable composition editing in the app until it can display charges,
breakdowns and both receipt roles; the server never silently
diverges — legacy clients keep reading correct totals throughout.

**Moving an expense (client contract).** Anyone who may edit an expense
may move it while it is outside any group (`canMove` in the detail). `GET /api/v1/expenses/[id]/move`
lists the caller's `groups` (`notInGroup` and `notJoined` name whoever is in
the way; both empty means it can go there; `amountInGroupCents` is its worth
in a group with another currency), the `people` on it, the `friends` it could
go to, and `hasOutsidePayments`. `POST` takes `{ groupId }` or
`{ fromUserId, toUserId }`, plus the `baseVersion` the caller saw, and answers
with the expense. The friend takes over exactly the other person's part,
including what they paid. Refusals change nothing: `409 people_not_in_group`,
`409 people_not_joined` (someone with an account would lose sight of it until
they accept; someone invited by email without one is fine),
`409 expense_in_group`, `409 expense_version_conflict`,
`403 not_a_group_member`, `400 participant_out_of_scope`.

**Activity, password, devices, default splits (client contracts).** All four
require the bearer session token; unauthenticated is `401 unauthorized`.

- `GET /api/v1/activity?limit=50&cursor=<opaque>` — the web Activity feed:
  expenses you paid for or share, settlements you are a party to, and
  friend-request declines involving you, newest first. With `events=all` it
  also has everything else in your groups and the changes to your expenses;
  without it, app versions that do not know those types never see them.
  `GET /api/v1/groups/:id/activity` is the same full feed for one group:
  identical entries, members only. `limit` defaults to
  50 and clamps at 100; pass the previous response's `nextCursor` back as
  `cursor` for the next page (`nextCursor: null` = feed exhausted). Each item
  is rendered-ready, with the same wording as web:

  ```json
  { "activity": [{
      "id": "…", "type": "expense",
      "actor": { "id": "…", "name": "Maya" }, "subject": null,
      "group": { "id": "…", "name": "Goa Trip" },
      "message": "Maya paid for “Dinner”",
      "data": { "expenseId": "…", "description": "Dinner", "category": "Food",
                "amountCents": 5000, "currency": "USD", "date": "2026-12-20",
                "voided": false, "hasReceipt": true,
                "participants": [{ "id": "…", "name": "Maya" }],
                "myShareCents": 2500 },
      "createdAt": "2026-12-20T18:04:00.000Z" }],
    "nextCursor": "…" }
  ```

  `type` is `expense`, `settlement` (actor = payer, subject = receiver,
  `data` carries `settlementId`, `amountCents`, `currency`, `status`,
  `recordedById`, `countsTowardBalance`, and `paidCurrency` /
  `paidAmountCents` when paid in another currency), `friend_request_declined`
  (`data.declinedByMe`), or an event: `expense_deleted`, `expense_restored` and,
  with `events=all`, `expense_edited`, `expense_moved`, `expense_receipt_added`,
  `member_joined` and others. Show an event by its `message`; its `data` has
  `expenseId` (null when the caller cannot open it), `description`,
  `amountCents` and `currency`, each null when there is none. In a group,
  `myShareCents` is null on expenses the caller is not part of. `group` is null outside a group; amounts are integer
  minor units; `createdAt` is a UTC instant — render it in the device zone.
  Bad paging input is `400 invalid_limit` / `400 invalid_cursor`.
- `POST /api/v1/auth/change-password` with
  `{ "currentPassword": "…", "newPassword": "…" }` — same rules as web
  Settings (new password: at least 10 characters, at most 72 bytes).
  Success: `200 { "status": "password_changed" }`; every **other** session is
  revoked and every trusted device is removed, while the session making the
  call stays signed in — warn the user before calling it. Errors:
  `403 current_password_wrong`, `400 password_too_short` /
  `password_too_long`, `429 too_many_attempts` after 5 wrong current
  passwords (15-minute lock, shared with account deletion).
- `GET /api/v1/trusted-devices` — own devices, newest-seen first:
  `{ "trustedDevices": [{ "id", "label" (e.g. "Safari on iPhone"),
  "userAgent", "ipAddress", "city", "region", "country", "location",
  "isCurrent", "expired", "createdAt", "lastSeenAt", "expiresAt" }] }`.
  Send the device token kept at sign-in as an `X-Device-Token` header to get
  `isCurrent: true` on this device; the stored token hash is never returned.
  `DELETE /api/v1/trusted-devices/:id` forgets one device
  (`200 { "deleted": true }`; someone else's id is
  `404 trusted_device_not_found`). Deleting a device does not end any live
  session — it only forces an emailed code at that device's next sign-in.
- Default splits: `GET /api/v1/settings/default-split` lists every rule
  (`{ "defaultSplits": [{ "id", "percentage", "groupId", "groupName",
  "otherUserId", "otherUserName" }] }`, nulls mark the global rule).
  `PUT` with `{ "percentage": 60, "otherUserId": "…" }` (or `groupId`, or
  neither for global) **upserts one rule per scope** — saving the same scope
  again replaces it, matching web Settings (earlier API versions appended
  duplicates). Group and friend together is `400 default_split_scope`.
  `DELETE /api/v1/settings/default-split/:id` removes one rule
  (`404 default_split_not_found` for someone else's id).

---

## ⚙️ Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (pooled) |
| `DATABASE_URL_UNPOOLED` | Direct connection string (migrations / `db push`) |
| `RESEND_API_KEY` | Resend API key for setup, code & reset email |
| `RESEND_FROM` | Sender identity, e.g. `SplitMojo <no-reply@yourdomain>` |
| `BLOB_READ_WRITE_TOKEN` | Enables Vercel Blob receipt storage (auto-set on Vercel) |
| `NEXT_PUBLIC_APP_URL` | Public base URL used in emailed links |
| `TRUST_PROXY` | `1` when behind a trusted proxy, so client IPs come from forwarding headers |
| `CRON_SECRET` | Bearer secret for the scheduled jobs in `vercel.json` |
| `PUSH_SENDING` | `on` to send push notifications; anything else keeps them off |
| `EXPO_ACCESS_TOKEN` | Optional: needed only if the Expo project requires signed push requests |
| `SENTRY_DSN` | Sentry DSN for server/edge error tracking (optional — see below) |
| `NEXT_PUBLIC_SENTRY_DSN` | Sentry DSN for browser error tracking (optional — see below) |

See [`.env.example`](.env.example) for the full template.

### Error tracking (Sentry)

Sentry is wired in (`@sentry/nextjs`, configs at the repo root) but
**inert until a DSN is set**: with no `SENTRY_DSN` /
`NEXT_PUBLIC_SENTRY_DSN` in the environment, the SDK never initializes
and the build is unchanged. To enable it, create a Sentry project and
set both variables to its DSN in the Vercel project's production
environment — no code change is needed. Sampling is conservative
(errors always, 10% of transactions, no PII, no session replay).

---

## 🧪 Tests

```bash
npm test   # vitest — 201 tests
```

- **Unit:** split & settlement math, debt simplification, currency round-trips, token lifecycle, lockout/throttle logic, input & upload validation, redirect safety, receipt-text parsing
- **DB-backed:** two-user IDOR suites, the full signup → login → device-code → reset flows (mail layer mocked), friend consent & group invitation rules, settlement confirm/void flows, itemization, account deletion & tombstoning

DB suites require `DATABASE_URL` pointing at the dedicated **test database**
(`splitmojo_test`) — never production — and clean up after themselves.
GitHub CI runs the full suite against the test database on every push and
nightly. `prisma migrate deploy` runs over the direct Neon host (the
`-pooler` suffix is stripped in `prisma.config.ts`) so the migration
advisory lock cannot stay held through the pooler; the app and tests
keep using the pooled `DATABASE_URL`. Schema changes ship as versioned Prisma migrations in
`prisma/migrations/` (baseline: `20261205174500_baseline`); nobody applies
DDL to production by hand.

**Deployments:** Vercel builds only the `main` (production) and
`staging` branches. The `ignoreCommand` in `vercel.json` skips the
build for every other branch, so pull-request previews do not pile up
stored deployments; CI on the pull request is the pre-merge gate, and
`staging` remains the pre-production environment. Manual/CLI deploys
(no git branch) still build.

**Migration deploy gate:** a pull request that contains a Prisma
migration must not merge until the production migration has been
applied (via `prisma migrate deploy` against production) before or at
merge time, and the PR must state that requirement explicitly. After
deploying, smoke-test a production user lookup (sign-in) before
calling the change done. A merged-but-unapplied migration once broke
production sign-in while the failure masqueraded as invalid
credentials; auth errors are now truthful (throttling and
infrastructure failures say so), but the gate is what prevents the
outage in the first place.

### End-to-end smoke tests

```bash
npm run test:e2e   # playwright — browser-level smoke suite
```

A small Playwright suite (`e2e/smoke.spec.ts`) drives a real browser
through the public pages and the core group flow — create a group,
invite a friend, add an equal-split expense, check the balance, then
record and confirm a settlement until the group settles up. It builds
the app and serves it locally on port 3100 against the **test database
only**: the launcher refuses to start unless the database URL points
at `splitmojo_test` (set `E2E_DATABASE_URL`, or keep the developer
`.test-db-url` file next to the repo). Auth is seeded directly — a
session row plus cookie, the same approach as the Vitest DB suites —
and the suite deletes everything it creates.

---

## 📦 Feature status

| Feature | Status |
|---|---|
| Expenses, groups, friends, settle-up, activity | ✅ Implemented |
| Simplify debts (groups + friends) | ✅ Implemented |
| Receipt upload + itemization v2 | ✅ Implemented |
| Receipt OCR (on-device, free) | ✅ Implemented |
| Calm balances & insights (dashboard, insights page, group) | ✅ Implemented |
| Interactive homepage demo | ✅ Implemented |
| Transaction import | 🟡 Stub — CSV rows → expenses; no live bank API |
| Currency conversion | 🟡 50 currencies; static seeded rate table for balances, ECB live rates at settle time where covered |

**Explicit non-goals:** payment processing (Venmo/PayPal), websockets, live bank APIs, OAuth/social login.

---

## 🛠️ Admin panel

Users with the `isAdmin` flag get an **Admin** section at `/admin` (everyone
else gets a 404 — there is no separate admin login; the flag unlocks the
panel on a normal account). Grant it directly in the database, e.g.
`UPDATE "User" SET "isAdmin" = true WHERE "email" = 'you@example.com';`

- **Overview** — user/group/expense totals, 30-day signup & expense charts,
  active users, live sessions, receipt storage, expense volume by currency,
  and the top failing sign-in IPs. Plus geo analytics (signups by country,
  active users by last-login country, top cities — stamped from the
  platform's IP-geo headers at signup and login, no tracking scripts) and
  database hygiene: a count of unclaimed bogus-style signups, with a nightly
  cleanup (Vercel cron) that deletes never-claimed signups older than 7 days
  and prunes login attempts older than 90 days. Disposable temp-mail
  domains are blocked at signup.
- **Users** — search and filter every account (including by signup
  country); per-user controls: grant/remove
  Pro or admin, verify an email, resend verification, send a password reset,
  sign out everywhere, remove trusted devices, suspend (blocks login after
  password verification and kills live sessions), and delete (tombstones the
  account, like self-service deletion; requires typing the account's email).
- **Groups** — browse and inspect any group; remove members; delete a group
  (requires typing its exact name).
- **Activity & Security** — the platform-wide activity feed, sign-in attempt
  analytics, most-targeted emails, and top failing IPs.
- **Feature flags** — manage the per-user rollout lists in `FeatureFlag`.
- **Feedback** — the in-app feedback inbox (Bug / Idea / Other), with
  resolve/reopen.
- **Audit log** — every mutating admin action is recorded (who, what, target,
  IP, timestamp) in `AdminAuditLog`, and the trail survives account deletions.

Safety rails: an admin cannot suspend, demote, or delete their own account,
and suspended accounts (including admins) lose access immediately.

---

## 📄 License

[MIT](LICENSE)

The MIT license covers the code in this repository. The **SplitMojo** name and
the Split Coin logo are trademarks of the project owner and are **not** licensed
under MIT — please don't use them to brand a fork or another service.

## 🔒 Privacy

The privacy policy for the hosted service is in
[PRIVACY.md](PRIVACY.md) and at
[splitmojo.com/privacy](https://splitmojo.com/privacy). Short version: no ads,
no analytics, no trackers, no data sales — and receipt scanning runs entirely
in your browser.
