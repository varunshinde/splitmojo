import { test, expect, type Browser, type BrowserContext } from "@playwright/test";
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

// Browser-level smoke suite (SDLC Phase 2). Drives a real browser
// through the public pages and the core money flow: create a group,
// invite a friend, add an equal-split expense, check the balance,
// then record + confirm a settlement until the group settles up.
//
// Auth is seeded, not typed: e2e/seed.ts (run via tsx, because
// Playwright's CommonJS spec loader cannot load the app's ESM
// module graph) creates two verified users, an ACCEPTED friendship
// and a DB Session per user — the same recipe as the Vitest DB
// suites. The raw session token is presented as the "session"
// cookie. playwright.config.ts has already forced DATABASE_URL to
// the guarded test database (splitmojo_test) before anything runs,
// and seed.ts re-checks that itself. Everything seeded is deleted
// again in afterAll, so the shared test database is left clean.

const BASE_URL = "http://127.0.0.1:3100";
const STATE_FILE = path.join(process.cwd(), "test-results", "e2e-state.json");

type State = {
  suffix?: string;
  nameA: string;
  nameB: string;
  emailA: string;
  emailB: string;
  groupName: string;
  expenseDesc: string;
  userAId: string;
  userBId: string;
  tokenA: string;
  tokenB: string;
  groupId?: string;
};

let state: State;

function runSeed(mode: "seed" | "teardown") {
  execFileSync("npx", ["tsx", "e2e/seed.ts", mode, STATE_FILE], {
    cwd: process.cwd(),
    stdio: "inherit",
    timeout: 120_000,
  });
}

async function authedContext(browser: Browser, token: string): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addCookies([{ name: "session", value: token, url: BASE_URL }]);
  return context;
}

test.beforeAll(() => {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  runSeed("seed");
  state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) as State;
});

test.afterAll(() => {
  runSeed("teardown");
});

test("public pages render: home shows the brand, login shows the form", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Split expenses with friends/ })).toBeVisible();
  await expect(page.getByRole("img", { name: "SplitMojo logo" }).first()).toBeVisible();
  await expect(page.getByText("SplitMojo keeps a running tab")).toBeVisible();

  await page.goto("/login");
  await expect(page.locator('label[for="email"]')).toHaveText("Email address");
  await expect(page.locator("#email")).toBeVisible();
  await expect(page.locator("#password")).toBeVisible();
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
});

test("public theme toggle: icon-only in header, persists across public pages", async ({ page }) => {
  await page.goto("/");
  const group = page.getByRole("radiogroup", { name: "Theme" });
  await expect(group).toBeVisible();
  // Icon-only: no visible Light/Dark/System words in the header control.
  await expect(group).not.toContainText(/Light|Dark|System/);
  const dark = group.getByRole("radio", { name: "Dark theme" });
  const box = await dark.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  // Default is System for a new visitor.
  await expect(group.getByRole("radio", { name: "System theme" })).toHaveAttribute("aria-checked", "true");
  await dark.click();
  await expect(dark).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).toHaveClass(/dark/);
  // The same stored choice carries across public pages.
  await page.goto("/login");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByRole("radio", { name: "Dark theme" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("radio", { name: "Light theme" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.goto("/signup");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await expect(page.getByRole("radio", { name: "Light theme" })).toHaveAttribute("aria-checked", "true");
});

test("core flow: group, invite, expense, balance, settle to zero", async ({ browser }) => {
  const contextA = await authedContext(browser, state.tokenA);
  const pageA = await contextA.newPage();

  // A creates the group and invites B by email.
  await pageA.goto("/groups");
  await pageA.getByLabel("Group name").fill(state.groupName);
  await pageA.getByLabel(/Invite members by email/).fill(state.emailB);
  await pageA.getByRole("button", { name: "Create group" }).click();
  await pageA.waitForURL(/\/groups\/[^/]+$/);
  const groupId = pageA.url().split("/").pop() ?? "";
  expect(groupId).not.toBe("");
  // Record the group id so teardown can clean it up even on failure.
  state.groupId = groupId;
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  await expect(pageA.getByRole("heading", { name: state.groupName })).toBeVisible();

  // A puts B on an expense without waiting for an answer.
  await pageA.goto(`/groups/${groupId}?tab=expenses`);
  const early = pageA.locator('form:has(input[name="description"])');
  await early.locator('input[name="description"]').fill("Early taxi");
  await early.locator('input[name="amount"]').fill("20");
  await early.getByRole("button", { name: /Split between/ }).click();
  await expect(pageA.getByRole("listbox").getByRole("option", { name: new RegExp(`${state.nameB}.*invited`) })).toHaveAttribute("aria-selected", "true");
  await pageA.getByRole("button", { name: /Done/ }).click();
  await early.getByRole("button", { name: "Add expense" }).click();
  await expect(pageA.getByText(/You.re owed USD 10\.00 in this group/)).toBeVisible();
  await pageA.goto(`/groups/${groupId}?tab=balances`);
  await expect(pageA.locator('section[aria-label="Everyone"]').getByText(`${state.nameB} (invited)`)).toBeVisible();
  await expect(pageA.getByRole("link", { name: "Record payment" })).toHaveCount(0);

  // B sees the invitation and nothing of the money yet.
  const contextB = await authedContext(browser, state.tokenB);
  const pageB = await contextB.newPage();
  await pageB.goto("/activity");
  await expect(pageB.getByRole("heading", { name: "Activity" })).toBeVisible();
  await expect(pageB.getByText("Early taxi")).toHaveCount(0);

  // B accepts the invitation from the dashboard card.
  await pageB.goto("/dashboard");
  await expect(pageB.getByRole("heading", { name: /Invitations/ })).toBeVisible();
  // Visible text only: right after a page load, React may still hold the
  // streamed content in a hidden <div id="S:0"> beside the shown copy, and
  // getByText matches both. (getByRole already skips hidden elements.)
  await expect(pageB.getByText(state.groupName).filter({ visible: true })).toBeVisible();
  // #298: the accessible name says which invitation this Accept targets.
  await pageB.getByRole("button", { name: `Accept group invitation to ${state.groupName}` }).click();
  // The accept action redirects B to the group page. Wait for that
  // redirect instead of navigating manually — an early goto can race
  // the action and render the page while B is still only invited.
  await pageB.waitForURL(new RegExp(`/groups/${groupId}$`));
  await expect(pageB.getByRole("heading", { name: state.groupName })).toBeVisible();
  await expect(pageB.getByText("Group invitation")).toHaveCount(0);

  // The taxi is B's now. B, who did not pay, edits it, and the history
  // says so. Then A deletes it, so the rest starts from zero.
  await pageB.goto(`/groups/${groupId}?tab=expenses`);
  await pageB.getByRole("link", { name: /Edit expense: Early taxi/ }).click();
  await pageB.locator("#edit-amount").fill("30");
  await pageB.getByRole("button", { name: "Save changes" }).click();
  await expect(pageB.getByText(/You owe USD 15\.00 in this group/)).toBeVisible();
  await pageA.goto(`/groups/${groupId}?tab=expenses`);
  await pageA.getByRole("link", { name: /Edit expense: Early taxi/ }).click();
  await expect(pageA.getByText(`${state.nameB} changed the amount (USD 20.00 to USD 30.00)`)).toBeVisible();
  pageA.once("dialog", (dialog) => dialog.accept());
  await pageA.getByRole("button", { name: /^Delete expense Early taxi/ }).click();
  await pageA.waitForURL(/\/(groups|dashboard|activity)/);

  // A adds a USD 60 expense, paid by A, split equally (the form default).
  // Reload first: A's tab still shows the group as rendered before B
  // accepted, when B was not yet a member (and not a participant).
  // The group opens on Balances; the expense form lives under Expenses.
  await pageA.goto(`/groups/${groupId}`);
  await pageA.getByRole("navigation", { name: "Group sections" }).getByRole("link", { name: "Expenses" }).click();
  const form = pageA.locator('form:has(input[name="description"])');
  await form.locator('input[name="description"]').fill(state.expenseDesc);
  await form.locator('input[name="amount"]').fill("60");
  // Participant picker: both members are selected by default; open it,
  // verify B is selected, search for B, and close with Done.
  await form.getByRole("button", { name: /Split between/ }).click();
  await expect(pageA.getByRole("listbox").getByRole("option", { name: new RegExp(state.nameB) })).toHaveAttribute("aria-selected", "true");
  await pageA.getByLabel("Search people").fill(state.nameB);
  await expect(pageA.getByRole("listbox").getByRole("option", { name: new RegExp(state.nameB) })).toBeVisible();
  await pageA.getByRole("button", { name: /Done/ }).click();
  await form.getByRole("button", { name: "Add expense" }).click();
  await expect(pageA.getByRole("heading", { name: state.expenseDesc })).toBeVisible();
  await expect(pageA.getByText(/You.re owed USD 30\.00 in this group/)).toBeVisible();

  // Balances tab: settle plan first, then Everyone — B owes half,
  // A gets half back. (Tab links are href-scoped: the global nav has
  // look-alike labels.)
  await pageA.getByRole("navigation", { name: "Group sections" }).getByRole("link", { name: "Balances" }).click();
  const everyone = pageA.locator('section[aria-label="Everyone"]');
  await expect(everyone.getByText("owes", { exact: true })).toBeVisible();
  await expect(everyone.getByText("gets back", { exact: true })).toBeVisible();
  await expect(everyone.getByText("$30.00")).toHaveCount(2); // #184: member coin labels use symbols; aria keeps USD

  // A records the settlement from the settle plan: the plan row opens
  // the settle ritual (person + amount preselected), and the literal
  // primary button records it. New settlements start PENDING: they
  // move no balance until the other party confirms, and the pending
  // entry is visible back on the balances tab.
  await pageA.getByRole("link", { name: "Record payment" }).click();
  await pageA.waitForURL(/\/settle\?/);
  await expect(pageA.getByText(new RegExp(`clears everything in ${state.groupName}`))).toBeVisible();
  await pageA.getByRole("button", { name: new RegExp(`Record ${state.nameB} paid you USD 30\\.00`) }).click();
  await pageA.waitForURL(/tab=balances/);
  await expect(pageA.getByText("Pending confirmation")).toBeVisible();

  // B confirms the payment. The confirm action commits, then
  // redirects B to the balances tab — wait for that redirect so the
  // settlement is final before A checks the result.
  await pageB.goto(`/groups/${groupId}?tab=balances`);
  await pageB.getByRole("button", { name: "Confirm", exact: true }).click();
  await pageB.waitForURL(/tab=balances/);
  await expect(pageB.locator('section[aria-label="Everyone"]').getByText("owes", { exact: true })).toHaveCount(0);

  // The group is settled: header and balances both say so.
  await pageA.goto(`/groups/${groupId}`);
  await expect(pageA.getByText(/You.re settled up in this group/).filter({ visible: true })).toBeVisible();
  await expect(pageA.getByText(/All settled in this group/).filter({ visible: true })).toBeVisible();
  // Split Coin theme: group coin + everyone's mini coins announce in words.
  await expect(pageA.getByRole("img", { name: `You're settled up in ${state.groupName}.` })).toBeVisible();
  await expect(pageA.getByText("Everyone’s coin")).toBeVisible();
  await expect(pageA.locator('section[aria-label="Everyone"]').getByText("owes", { exact: true })).toHaveCount(0);

  await contextA.close();
  await contextB.close();
});

test("move an expense between friends into the group; both activity pages say the same", async ({ browser, request }) => {
  const api = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });
  const { friends } = await (await request.get("/api/v1/bootstrap", api(state.tokenA))).json();
  const friend = friends.find((f: { name: string }) => f.name === state.nameB);
  const { user } = await (await request.get("/api/v1/me", api(state.tokenA))).json();
  const created = await request.post("/api/v1/expenses", {
    ...api(state.tokenA),
    data: { description: "Airport cab", amountCents: 4000, currency: "USD", participants: [{ userId: user.id }, { userId: friend.id }] },
  });
  expect(created.status()).toBe(201);
  const { expense } = await created.json();

  // B neither paid nor added it, and moves it.
  const contextB = await authedContext(browser, state.tokenB);
  const pageB = await contextB.newPage();
  await pageB.goto(`/expenses/${expense.id}/edit`);
  await pageB.getByLabel("Into a group").selectOption(state.groupId!);
  await pageB.getByRole("button", { name: "Move to group" }).click();
  await pageB.waitForURL(new RegExp(`/groups/${state.groupId}\\?tab=expenses`));
  await expect(pageB.getByText("Expense moved.")).toBeVisible();
  await expect(pageB.getByRole("link", { name: /Edit expense: Airport cab/ })).toBeVisible();

  const rows = async (path: string) => {
    await pageB.goto(path);
    const row = pageB.locator('[id^="activity-"]').filter({ hasText: "Airport cab" }).filter({ visible: true });
    await expect(row).toHaveCount(2);
    return (await row.allInnerTexts()).map((t) => t.replace(state.groupName, "").replace(/\s+/g, " ").trim());
  };
  const inGroup = await rows(`/groups/${state.groupId}?tab=activity`);
  expect(await rows("/activity")).toEqual(inGroup);
  expect(inGroup[0]).toContain("You moved “Airport cab” into the group");
  expect(inGroup[1]).toContain("your share USD 20.00");

  await request.post(`/api/v1/expenses/${expense.id}/delete`, api(state.tokenA));
  await contextB.close();
});

test("global search overlay: pill and Cmd+K find the group, Enter opens it", async ({ browser }) => {
  const context = await authedContext(browser, state.tokenA);
  const page = await context.newPage();
  await page.goto("/dashboard");

  // Split Coin hero announces the position in words.
  await expect(page.getByRole("img", { name: /overall|All settled/ })).toBeVisible();

  // Header pill opens the overlay; typing finds the group by name.
  await page.getByRole("button", { name: "Search friends, groups, and expenses" }).click();
  const input = page.getByRole("combobox", { name: "Search friends, groups, and expenses" });
  await expect(input).toBeFocused();
  await input.fill(state.groupName);
  const listbox = page.getByRole("listbox", { name: "Search results" });
  await expect(listbox.getByRole("option", { name: new RegExp(state.groupName) }).first()).toBeVisible();
  await expect(listbox.getByRole("option", { name: new RegExp(`Add expense in ${state.groupName}`) })).toBeVisible();

  // Arrow down to the group option if an action is first, then Enter.
  await input.press("Enter");
  await page.waitForURL(/\/groups\//);

  // Cmd+K reopens from the group page; Esc closes and focus returns.
  await page.keyboard.press("Control+k");
  await expect(input).toBeVisible();
  await input.press("Escape");
  await expect(input).toHaveCount(0);

  // #255: with a recent search saved, empty query still offers the
  // suggested actions below the recents.
  await page.getByRole("button", { name: "Search friends, groups, and expenses" }).click();
  await expect(page.getByText("Recent searches")).toBeVisible();
  await expect(page.getByRole("option", { name: /Add expense/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Scan receipt/ })).toBeVisible();

  // #257/#259: the expense row says it edits, and labels your share
  // over the total (USD 60 split equally with B).
  await input.fill(state.expenseDesc);
  await expect(
    page.getByRole("option", { name: new RegExp(`Edit expense ${state.expenseDesc}, your share USD 30\\.00, total USD 60\\.00`) }),
  ).toBeVisible();
  await expect(page.getByText("your share", { exact: true })).toBeVisible();
  await input.press("Escape");

  await context.close();
});

test("scan flow: header menu scan reads a receipt into item rows; exact split shows names", async ({ browser }) => {
  const contextA = await authedContext(browser, state.tokenA);
  const page = await contextA.newPage();
  await page.goto("/dashboard");

  // Draw a clean receipt on a canvas in-page (no binary fixture to
  // commit) and hand it to the file chooser the menu opens. This is
  // the regression test for the owner-reported dead "Scan receipt"
  // menu item: the menu unmounting must not kill the file input.
  const receiptBase64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 760;
    canvas.height = 760;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#111111";
    ctx.font = "bold 34px monospace";
    ctx.textAlign = "center";
    ctx.fillText("CAFE MOJO", 380, 70);
    ctx.font = "30px monospace";
    ctx.textAlign = "left";
    const lines: [string, string][] = [
      ["Latte", "5.50"],
      ["Croissant", "4.75"],
      ["Subtotal", "10.25"],
      ["Tax", "0.87"],
      ["TOTAL", "11.12"],
    ];
    lines.forEach(([name, price], i) => {
      const y = 170 + i * 64;
      ctx.fillText(name, 60, y);
      ctx.textAlign = "right";
      ctx.fillText(price, 700, y);
      ctx.textAlign = "left";
    });
    return canvas.toDataURL("image/png").split(",")[1];
  });

  await page.getByRole("button", { name: "+ Add expense" }).click();
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("menu").getByRole("button", { name: /Scan receipt/ }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: "receipt.png",
    mimeType: "image/png",
    buffer: Buffer.from(receiptBase64, "base64"),
  });

  // On-device OCR (WASM) can take a while on first load.
  await page.waitForURL(/\/expenses\/new/, { timeout: 90_000 });
  await expect(page.getByText("Receipt attached")).toBeVisible();
  await expect(page.locator('input[name="amount"]')).toHaveValue("11.12");
  // Scanned items land as individual editable rows.
  await expect(page.getByLabel("Item description").first()).toHaveValue(/Latte/i);
  // #360: scanning suggests Items but every mode stays visible, and
  // the scanned tax lands as a composition line.
  await expect(page.getByRole("button", { name: "Items", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Shares", exact: true })).toBeVisible();
  await expect(page.getByLabel("Tax amount")).toHaveValue("0.87");

  // Add B as a participant, switch Items -> Shares -> Exact, and
  // check items/charges survive and Exact rows show both names.
  await page.getByRole("button", { name: /Split between/ }).click();
  await page.getByRole("listbox").getByRole("option", { name: new RegExp(state.nameB) }).click();
  await page.getByRole("button", { name: /Done/ }).click();
  await page.getByRole("button", { name: "Shares", exact: true }).click();
  await expect(page.getByLabel("Tax amount")).toHaveValue("0.87");
  await page.getByRole("button", { name: "Exact", exact: true }).click();
  await expect(page.getByLabel(new RegExp(`Exact amount for ${state.nameB}`))).toBeVisible();
  await expect(page.getByText(state.nameB, { exact: false }).first()).toBeVisible();

  await contextA.close();
});

test("split coin theme: friends mini coins, insights coins, split preview coin", async ({ browser }) => {
  const context = await authedContext(browser, state.tokenA);
  const page = await context.newPage();

  // Friends list: the settled friend's coin+name link announces the
  // settled position in words (ux-audit #69: one link, coin decorative
  // inside it, balance in the link's accessible name).
  await page.goto("/friends");
  await expect(page.getByRole("link", { name: `${state.nameB}: settled up` })).toBeVisible();

  // Friend page: pair coin hero announces the settled position.
  await page.goto(`/friends/${state.userBId}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("img", { name: new RegExp(`Settled up with ${state.nameB}`) })).toBeVisible();

  // Insights (#124/#146): interactive category coin slices are
  // buttons announcing their amounts; over-time bars announce numbers.
  await page.goto("/insights");
  await expect(page.getByRole("group", { name: "Spending by category coin" })).toBeVisible();
  await expect(page.getByRole("button", { name: /General: USD 30\.00, 100%/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /Spending over time:/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Where it went" })).toBeVisible();

  // Add expense: typing an amount splits the preview coin live.
  await page.goto("/expenses/new");
  await page.getByLabel("Final total", { exact: true }).fill("30");
  await expect(page.getByRole("img", { name: /Split preview:/ })).toBeVisible();
  await expect(page.getByText("How it splits")).toBeVisible();

  await context.close();
});

test("scan placement: action cluster on dashboard, group, and friend; banner gone", async ({ browser }) => {
  const context = await authedContext(browser, state.tokenA);
  const page = await context.newPage();

  // Dashboard: Scan + Add pair right under the coin; the old
  // mid-page banner copy is gone.
  await page.goto("/dashboard");
  await expect(page.getByRole("button", { name: "Scan a receipt", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add expense", exact: true })).toBeVisible();
  await expect(page.getByText("Start an expense from a photo")).toHaveCount(0);

  // Group page: contextual pair under the group coin.
  await page.goto(`/groups/${state.groupId}`);
  await expect(
    page.getByRole("button", { name: `Scan a receipt into ${state.groupName}` }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: `Add an expense to ${state.groupName}` }),
  ).toBeVisible();

  // Friend page: pair with the friend preselected in both doors.
  await page.goto(`/friends/${state.userBId}`);
  await page.waitForLoadState("networkidle");
  await expect(
    page.getByRole("button", { name: `Scan a receipt to split with ${state.nameB}` }),
  ).toBeVisible();
  const addLink = page.getByRole("link", { name: `Add an expense split with ${state.nameB}` });
  await expect(addLink).toBeVisible();
  await expect(addLink).toHaveAttribute("href", `/expenses/new?friend=${state.userBId}`);

  await context.close();
});

test("ux-audit regressions: no mobile horizontal overflow, compact settle rows", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
  const page = await context.newPage();

  // #60: group page (long contextual Scan/Add labels) must not overflow.
  await page.goto(`/groups/${state.groupId}`);
  const groupOverflow = await page.evaluate(() => {
    const de = document.documentElement;
    return { clientW: de.clientWidth, scrollW: de.scrollWidth };
  });
  expect(groupOverflow.scrollW).toBeLessThanOrEqual(groupOverflow.clientW + 1);

  // #62: dashboard settle rows stay compact (no two-line wrap) and the
  // page does not overflow horizontally.
  await page.goto("/dashboard");
  const dash = await page.evaluate(() => {
    const de = document.documentElement;
    const section = document.querySelector('section[aria-label="Needs attention"]');
    const rowHeights = section
      ? [...section.querySelectorAll("a,button")]
          .filter((el) => el.textContent?.includes("Settle up"))
          .map((el) => Math.round(el.closest("div")?.parentElement?.getBoundingClientRect().height ?? 0))
      : [];
    const block = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Block inviter");
    return { clientW: de.clientWidth, scrollW: de.scrollWidth, rowHeights, blockClass: block?.className ?? null };
  });
  expect(dash.scrollW).toBeLessThanOrEqual(dash.clientW + 1);
  for (const h of dash.rowHeights) expect(h).toBeLessThanOrEqual(80);
  // #63: Block inviter never renders in disabled-looking neutral-400.
  if (dash.blockClass) expect(dash.blockClass).not.toContain("text-neutral-400");

  // #170: settle chooser and per-person ritual (scope selector when
  // multi-scope) must not overflow a 390px viewport; amounts stay
  // inside it.
  for (const path of ["/settle", `/settle?person=${state.userBId}`]) {
    await page.goto(path);
    const settle = await page.evaluate(() => {
      const de = document.documentElement;
      const amountRights = [...document.querySelectorAll("span")]
        .filter((el) => /^(USD|EUR|INR) [\d,]+\.\d{2}$/.test(el.textContent?.trim() || ""))
        .map((el) => Math.round(el.getBoundingClientRect().right));
      return { clientW: de.clientWidth, scrollW: de.scrollWidth, amountRights };
    });
    expect(settle.scrollW, path).toBeLessThanOrEqual(settle.clientW + 1);
    for (const right of settle.amountRights) expect(right, path).toBeLessThanOrEqual(settle.clientW + 1);
  }

  await context.close();
});

test("ux-audit regressions 2: self-email, guarded destructive taps, settlement amount, mobile rows", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
  const page = await context.newPage();
  const dialogs: string[] = [];
  let acceptDialogs = false;
  page.on("dialog", async (d) => {
    dialogs.push(d.message());
    if (acceptDialogs) await d.accept(); else await d.dismiss();
  });

  // #66: friend row actions share one line; balance stays top-right.
  await page.goto("/friends");
  // ConfirmButton guards are client-side: wait for hydration so the
  // click cannot race ahead of the dialog handler on a loaded CI box.
  await page.waitForLoadState("networkidle");
  const row = await page.evaluate(() => {
    const btns = [...document.querySelectorAll("a,button")].filter((b) => ["+ Expense", "Remove", "Block"].includes(b.textContent?.trim() ?? ""));
    return btns.map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent?.trim(), x: Math.round(r.x), y: Math.round(r.y), h: Math.round(r.height) }; });
  });
  expect(row).toHaveLength(3);
  expect(Math.max(...row.map((b) => b.y)) - Math.min(...row.map((b) => b.y))).toBeLessThanOrEqual(2);
  expect(row.map((b) => b.x)).toEqual([...row.map((b) => b.x)].sort((a, b) => a - b));
  for (const b of row) expect(b.h).toBeGreaterThanOrEqual(44);

  // #67: Remove asks first, naming the friend; dismissing keeps them.
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect.poll(() => dialogs.some((m) => m.includes(`Remove ${state.nameB}?`))).toBe(true);
  await expect(page.getByRole("link", { name: state.nameB })).toBeVisible();

  // #65: adding your own email explains itself, never a server error.
  await page.locator("#email").fill(state.emailA.toUpperCase());
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByText("That's your own email address.")).toBeVisible();
  await expect(page.getByText(/server error occurred/i)).toHaveCount(0);

  // #71 + #70: settlement row shows its amount; ledger rows stay compact.
  await page.goto(`/friends/${state.userBId}`);
  await page.waitForLoadState("networkidle");
  const settlement = page.locator("article", { hasText: "Pending confirmation" });
  await expect(settlement).toContainText("USD 30.00");
  const heights = await page.evaluate(() => [...document.querySelectorAll("article")].map((a) => Math.round(a.getBoundingClientRect().height)));
  for (const h of heights) expect(h).toBeLessThan(260);

  // #72: Reject asks first (naming amount); dismiss keeps it pending,
  // accepting reports "rejected", not "voided".
  dialogs.length = 0;
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  await expect.poll(() => dialogs.some((m) => m.includes("Reject this payment?") && m.includes("USD 30.00"))).toBe(true);
  await expect(page.getByText("Pending confirmation")).toBeVisible();
  acceptDialogs = true;
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(page.getByText(/Settlement rejected/)).toBeVisible();

  await context.close();
});

test("ux-audit regressions 3: one tab stop, 44px friend link, legend reconciles", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
  const page = await context.newPage();

  // #68: no button nested in a link anywhere on Friends (header
  // Settle up and per-row + Expense included); each is one link.
  await page.goto("/friends");
  await page.waitForLoadState("networkidle");
  const nested = await page.evaluate(() => document.querySelectorAll("a button").length);
  expect(nested).toBe(0);
  await expect(page.getByRole("link", { name: "Settle up", exact: true })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "+ Expense", exact: true })).toHaveCount(1);

  // #69: coin + name + email is one link at least 44px tall.
  const friendLink = page.getByRole("link", { name: new RegExp(state.nameB) });
  const box = await friendLink.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThan(150);

  // #73: the core flow left a confirmed USD 30 settlement from B, so
  // the hero legend must name it — covered 30/0 minus 30 received
  // reconciles with the settled headline. #74: amounts stay on one
  // line and the separator dot is hidden while entries stack.
  await page.goto(`/friends/${state.userBId}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(`${state.nameB} paid you in settlements`)).toBeVisible();
  await expect(page.getByText("All settled", { exact: true })).toBeVisible();
  const legend = await page.evaluate(() => {
    const amounts = [...document.querySelectorAll("p span.whitespace-nowrap")].map((s) =>
      Math.round(s.getBoundingClientRect().height),
    );
    const separators = [...document.querySelectorAll("p span")].filter(
      (s) => s.textContent === "·" && (s as HTMLElement).offsetParent !== null,
    ).length;
    return { amounts, separators, nested: document.querySelectorAll("a button").length };
  });
  expect(legend.amounts.length).toBeGreaterThanOrEqual(3);
  for (const h of legend.amounts) expect(h).toBeLessThanOrEqual(28);
  expect(legend.separators).toBe(0);
  expect(legend.nested).toBe(0);

  await context.close();
});

test("ux-audit regressions 4: insights bar labels never overlap, category amounts one line (#77/#124)", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
  const page = await context.newPage();
  await page.goto("/insights?period=6m");
  await page.waitForLoadState("networkidle");

  const mobile = await page.evaluate(() => {
    const labels = [...document.querySelectorAll("[data-bucket-amount]")].map((el) => {
      const r = el.getBoundingClientRect();
      return { text: (el as HTMLElement).innerText.trim(), left: r.left, right: r.right };
    });
    const cat = document.querySelector('section[aria-label="Where it went"]');
    const catAmounts = cat
      ? [...cat.querySelectorAll("span.whitespace-nowrap")].map((el) => ({
          text: el.textContent?.trim() ?? "",
          h: Math.round(el.getBoundingClientRect().height),
          wrap: getComputedStyle(el).whiteSpace,
        }))
      : [];
    const trend = document.querySelector('section[aria-label="Over time"]');
    return {
      labels,
      catAmounts,
      trendText: trend?.textContent?.replace(/\s+/g, " ") ?? "",
      trendAria: trend?.querySelector("[role=img]")?.getAttribute("aria-label") ?? "",
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    };
  });
  // Six monthly bars labeled, compact (no repeated currency code), no overlap.
  expect(mobile.labels).toHaveLength(6);
  for (const label of mobile.labels) expect(label.text).not.toContain("USD");
  for (let i = 0; i + 1 < mobile.labels.length; i++) {
    expect(mobile.labels[i].right).toBeLessThanOrEqual(mobile.labels[i + 1].left + 0.5);
  }
  expect(mobile.trendText).toContain("Amounts in USD, rounded.");
  expect(mobile.trendAria).toContain("USD 30.00");
  expect(mobile.catAmounts.length).toBeGreaterThanOrEqual(1);
  for (const amount of mobile.catAmounts) {
    expect(amount.wrap).toBe("nowrap");
    expect(amount.h).toBeLessThanOrEqual(28);
  }
  expect(mobile.scrollW).toBeLessThanOrEqual(mobile.clientW + 1);
  await context.close();
});

test("ux-audit regressions 5: activity amount column flush right, settle name never one letter (#107/#87)", async ({ browser }) => {
  // Fresh group expense so B owes A again: dashboard queue row exists
  // and Activity mixes expense + settlement rows.
  const setup = await authedContext(browser, state.tokenA);
  const setupPage = await setup.newPage();
  await setupPage.goto(`/groups/${state.groupId}?tab=expenses`);
  const form = setupPage.locator('form:has(input[name="description"])');
  await form.locator('input[name="description"]').fill(`E2E activity symmetry ${state.suffix ?? ""}`);
  await form.locator('input[name="amount"]').fill("47");
  await form.getByRole("button", { name: "Add expense" }).click();
  await expect(setupPage.getByText(/You.re owed USD 23\.50/)).toBeVisible();
  await setup.close();

  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
    await context.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
    const page = await context.newPage();

    // #107: every Activity amount shares one right edge.
    await page.goto("/activity");
    await page.waitForLoadState("networkidle");
    const rights = await page.evaluate(() =>
      [...document.querySelectorAll("[data-activity-amount]")].map((el) => Math.round(el.getBoundingClientRect().right * 10) / 10),
    );
    expect(rights.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...rights) - Math.min(...rights)).toBeLessThanOrEqual(1);
    const actOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(actOverflow).toBeLessThanOrEqual(1);

    // #87: dashboard settle name is a readable name at this width —
    // including desktop, where the row lives in the 22rem rail.
    await page.goto("/dashboard");
    await page.waitForLoadState("networkidle");
    const names = await page.evaluate(() =>
      [...document.querySelectorAll('section[aria-label="Needs attention"] [data-settle-name]')].map((el) => {
        const r = el.getBoundingClientRect();
        return { text: (el as HTMLElement).innerText.replace(/\s+/g, " ").trim(), width: Math.round(r.width), scrollW: (el as HTMLElement).scrollWidth, clientW: (el as HTMLElement).clientWidth };
      }),
    );
    expect(names.length).toBeGreaterThanOrEqual(1);
    for (const n of names) {
      expect(n.width).toBeGreaterThan(80);
      expect(n.text).toContain("→");
      // Truncation, if any, still shows most of the sentence — never
      // a single stray letter.
      expect(n.text.length).toBeGreaterThan(5);
    }
    await context.close();
  }
});

test("ux-audit regressions 6: insights empty period keeps controls, categorical coin, visible dates (#110-#114/#124)", async ({ browser }) => {
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const now = new Date();
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const lastMonthLabel = `${MONTHS[lastMonth.getUTCMonth()]} ${lastMonth.getUTCFullYear()}`;

  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
    await context.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
    const page = await context.newPage();

    // Empty last month: controls stay, the viewed month is named in
    // the stepper, and no category section fabricates data.
    await page.goto("/insights?period=last-month");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(new RegExp(`No shared spending in ${lastMonthLabel}`))).toBeVisible();
    await expect(page.getByRole("link", { name: lastMonthLabel })).toBeVisible();
    await expect(page.locator('section[aria-label="Where it went"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Spent with/ })).toBeVisible();

    // This month: Top expenses dates fully visible; category slices
    // are categorical colors, never the owed/owe direction colors.
    await page.goto("/insights");
    await page.waitForLoadState("networkidle");
    const top = await page.evaluate(() => {
      const dates = [...document.querySelectorAll("[data-top-expense-date]")].map((el) => ({
        text: el.textContent?.trim() ?? "",
        scrollW: (el as HTMLElement).scrollWidth,
        clientW: (el as HTMLElement).clientWidth,
      }));
      const cat = document.querySelector('section[aria-label="Where it went"]');
      const sliceFills = [...(cat?.querySelectorAll("svg path") ?? [])].map((p) => p.getAttribute("fill"));
      return { dates, sliceFills, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    expect(top.dates.length).toBeGreaterThanOrEqual(1);
    for (const date of top.dates) {
      expect(date.text).toMatch(/· (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}$/);
      expect(date.scrollW).toBeLessThanOrEqual(date.clientW + 1);
    }
    expect(top.sliceFills.length).toBeGreaterThanOrEqual(1);
    for (const fill of top.sliceFills) expect(["#1CC29F", "#FF652F"]).not.toContain(fill);
    expect(top.overflow).toBeLessThanOrEqual(1);
    await context.close();
  }
});

test("ux-audit regressions 7: search is modal, multi-word matches, rows align (#118/#120/#122)", async ({ browser }) => {
  // Mobile: overlay covers the tab bar; reversed-token query finds the
  // expense; every section label shares one x-position.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
  const page = await context.newPage();
  await page.goto("/dashboard");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Search friends, groups, and expenses" }).click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  await expect(dialog).toBeVisible();
  // #118: the Friends tab position now hits the dialog, not the tab bar.
  const covered = await page.evaluate(() => {
    const el = document.elementFromPoint(70, window.innerHeight - 30);
    return !!el?.closest('[role="dialog"]');
  });
  expect(covered).toBe(true);
  // #120: reversed tokens find the seeded dinner expense.
  await dialog.getByRole("combobox").fill(`${state.suffix} dinner`);
  await expect(dialog.getByRole("option", { name: new RegExp(state.expenseDesc) })).toBeVisible();
  // #122: sublabel front-loads paid-by; labels align across sections.
  await dialog.getByRole("combobox").fill("e2e");
  await expect(dialog.getByRole("option", { name: new RegExp(`^${state.nameB}`) })).toBeVisible();
  const geometry = await page.evaluate(() => {
    const labels = [...document.querySelectorAll("[data-search-label]")].map((el) =>
      Math.round(el.getBoundingClientRect().x),
    );
    const rows = [...document.querySelectorAll('[role="option"]')].map((el) =>
      Math.round(el.getBoundingClientRect().height),
    );
    const sublabels = [...document.querySelectorAll('[role="option"]')].map((el) => el.textContent ?? "");
    return { labels, rows, sublabels };
  });
  expect(geometry.labels.length).toBeGreaterThanOrEqual(3);
  expect(Math.max(...geometry.labels) - Math.min(...geometry.labels)).toBeLessThanOrEqual(1);
  for (const h of geometry.rows) expect(h).toBeGreaterThanOrEqual(60);
  expect(geometry.sublabels.some((t) => t.includes("paid by"))).toBe(true);
  await context.close();

  // Desktop: Tab cycles inside the dialog only; Escape from Cancel closes.
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await desktop.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
  const deskPage = await desktop.newPage();
  await deskPage.goto("/dashboard");
  await deskPage.waitForLoadState("networkidle");
  await deskPage.keyboard.press("Control+k");
  const deskDialog = deskPage.getByRole("dialog", { name: "Search" });
  await expect(deskDialog).toBeVisible();
  for (let i = 0; i < 6; i++) {
    await deskPage.keyboard.press("Tab");
    const inside = await deskPage.evaluate(
      () => !!document.activeElement?.closest('[role="dialog"]'),
    );
    expect(inside).toBe(true);
  }
  await deskDialog.getByRole("button", { name: "Cancel" }).focus();
  await deskPage.keyboard.press("Escape");
  await expect(deskDialog).toHaveCount(0);
  await desktop.close();
});

test("ux-audit regressions 8: insights lens + scope settle labels (#124/#125)", async ({ browser }) => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
    await context.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
    const page = await context.newPage();

    // Insights lens: period pills, Spent with, story/covered/rhythm.
    await page.goto("/insights");
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("link", { name: "7D", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "All", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Who covered it" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Spending rhythm" })).toBeVisible();
    // #146: tapping a legend row filters the list in place (no URL change).
    await page.getByRole("button", { name: /General \d+ expense/ }).click();
    await expect(page.getByRole("heading", { name: "General expenses" })).toBeVisible();
    expect(page.url()).not.toContain("category=");
    await page.getByRole("button", { name: "Clear filter" }).click();
    await expect(page.getByRole("heading", { name: "Top expenses" })).toBeVisible();
    await page.getByRole("link", { name: "7D", exact: true }).click();
    await page.waitForURL(/period=7d/);
    await expect(page.getByText(/Your share · Last 7 days/)).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    // Settle chooser rows carry scope labels; group page names its
    // own settle scope and settled state independently.
    await page.goto("/settle");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(/Each row is one scope/)).toBeVisible();
    await page.goto(`/groups/${state.groupId}?tab=balances`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "Settle this group" })).toBeVisible();
    await expect(page.getByText(/balances outside this group are untouched/)).toBeVisible();
    await context.close();
  }
});

test("ux-audit regression: dashboard Insights doorway is mobile-only (#137)", async ({ browser }) => {
  // Mobile: slim whole-row doorway, >=44px, navigates to Insights.
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await mobile.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
  const mPage = await mobile.newPage();
  await mPage.goto("/dashboard");
  await mPage.waitForLoadState("networkidle");
  const doorway = mPage.getByRole("link", { name: /Insights: your share this month/ });
  await expect(doorway).toBeVisible();
  const box = await doorway.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await expect(mPage.getByRole("heading", { name: "Your spending" })).toHaveCount(0);
  const overflow = await mPage.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  // Subline wraps, never truncates: top category stays readable.
  const sublineFits = await doorway.evaluate((el) => {
    const sub = el.querySelectorAll("span")[2];
    return sub ? sub.scrollWidth <= sub.clientWidth + 1 : false;
  });
  expect(sublineFits).toBe(true);
  await doorway.click();
  await mPage.waitForURL(/\/insights/);
  await mobile.close();

  // Desktop + tablet boundary: no doorway/card; sidebar Insights shows.
  for (const width of [768, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
    const page = await context.newPage();
    await page.goto("/dashboard");
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("link", { name: /Insights: your share this month/ })).toBeHidden();
    await expect(page.getByRole("heading", { name: "Your spending" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Insights", exact: true }).first()).toBeVisible();
    await context.close();
  }
});

test("ux-audit regression 9: rhythm day panel stays beside heatmap, donut coin (#153)", async ({ browser }) => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const context = await browser.newContext({
      viewport,
      isMobile: viewport.width < 500,
      hasTouch: viewport.width < 500,
    });
    await context.addCookies([{ name: "session", value: state.tokenA, url: BASE_URL }]);
    const page = await context.newPage();
    await page.goto("/insights");
    await page.waitForLoadState("networkidle");

    // Donut: annulus path with a real hole, small bare center.
    const donut = await page.evaluate(() => {
      const root = document.querySelector("[data-category-donut]");
      const path = root?.querySelector("svg path");
      const center = root?.querySelector("div");
      return {
        d: path?.getAttribute("d") ?? "",
        fillRule: path?.getAttribute("fill-rule") ?? "",
        centerText: center?.textContent ?? "",
      };
    });
    expect(donut.d).toContain("A 17.5 17.5");
    expect(donut.d).not.toContain("M 32 32");
    expect(donut.fillRule).toBe("evenodd");

    // Category tap: center swaps, results adjacent under the coin.
    await page.getByRole("button", { name: /General \d+ expense/ }).click();
    await expect(page.getByRole("button", { name: "Clear the General filter" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "General expenses" })).toBeVisible();
    await page.getByRole("button", { name: "Clear filter" }).click();
    await expect(page.getByRole("heading", { name: "Top expenses" })).toBeVisible();

    // Rhythm day tap: no scroll, panel beside (desktop) / beneath (mobile).
    const spendCell = page.locator('button[data-rhythm-day][aria-label*="USD"]:not([aria-label*="USD 0.00"])').first();
    // Natural reading position: rhythm section at the top of the
    // viewport, so the adjacent panel must land in the same viewport.
    await page.evaluate(() => {
      const section = document.querySelector('section[aria-label="Spending rhythm"]');
      const top = (section?.getBoundingClientRect().top ?? 0) + window.scrollY;
      window.scrollTo(0, top - 80);
    });
    const before = await page.evaluate(() => {
      const cell = document.querySelector('button[data-rhythm-day][aria-label*="USD"]:not([aria-label*="USD 0.00"])');
      const rect = cell?.getBoundingClientRect();
      return { scrollY: window.scrollY, cellTop: rect?.top ?? -1, cellRight: rect?.right ?? -1 };
    });
    await spendCell.click();
    const panel = page.locator("[data-rhythm-day-panel]");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("heading", { name: /Expenses on/ })).toBeVisible();
    const after = await page.evaluate(() => {
      const cell = document.querySelector('button[data-rhythm-day][aria-pressed="true"]');
      const panelEl = document.querySelector("[data-rhythm-day-panel]");
      const grid = document.querySelector('[aria-label^="Daily spending"]');
      const c = cell?.getBoundingClientRect();
      const p = panelEl?.getBoundingClientRect();
      const g = grid?.getBoundingClientRect();
      return {
        scrollY: window.scrollY,
        cellTop: c?.top ?? -1,
        panelLeft: p?.left ?? -1,
        panelTop: p?.top ?? -1,
        gridRight: g?.right ?? -1,
        gridBottom: g?.bottom ?? -1,
        innerHeight: window.innerHeight,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    expect(Math.abs(after.scrollY - before.scrollY)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.cellTop - before.cellTop)).toBeLessThanOrEqual(1);
    expect(after.overflow).toBeLessThanOrEqual(1);
    if (viewport.width >= 1024) {
      expect(after.panelLeft).toBeGreaterThanOrEqual(after.gridRight);
    } else {
      expect(after.panelTop).toBeGreaterThanOrEqual(after.gridBottom);
      expect(after.panelTop).toBeLessThan(after.innerHeight);
    }
    // Tap again clears; panel unmounts without scrolling.
    await spendCell.click();
    await expect(panel).toHaveCount(0);
    const clearedScroll = await page.evaluate(() => window.scrollY);
    expect(Math.abs(clearedScroll - before.scrollY)).toBeLessThanOrEqual(1);
    await context.close();
  }
});

test("currencies (#185): searchable picker, whole-yen expense, no mobile overflow", async ({ browser }) => {
  const context = await authedContext(browser, state.tokenA);
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/groups/${state.groupId}?tab=expenses`);
  const form = page.locator('form:has(input[name="description"])');
  await form.locator('input[name="description"]').fill("Tokyo dinner e2e");
  // Open the currency picker and search by name fragment.
  await form.locator("#group-expense-currency").click();
  await page.getByLabel("Search currencies").fill("yen");
  const jpy = page.getByRole("option", { name: /JPY.*Japanese Yen/ });
  await expect(jpy).toBeVisible();
  const box = await jpy.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await jpy.click();
  await expect(form.locator('input[name="currency"]')).toHaveValue("JPY");
  // Whole-yen input: step 1, no decimal places.
  const amount = form.locator('input[name="amount"]');
  await expect(amount).toHaveAttribute("step", "1");
  await amount.fill("12000");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await form.getByRole("button", { name: "Add expense" }).click();
  await expect(page.getByRole("heading", { name: "Tokyo dinner e2e" })).toBeVisible();
  await expect(page.getByText("JP¥12,000")).toBeVisible();
  await expect(page.getByText(/Split: You JPY 6,000/)).toBeVisible();
  await context.close();
});
