import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";

// Push notifications end to end against the test database: real API
// handlers and web actions queue, a stand-in push service records what
// would reach a phone. Skipped without DATABASE_URL.
try {
  for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch {}

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
}));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; html: string }[] }));
vi.mock("../lib/mail", async (original) => ({
  ...(await original<typeof import("../lib/mail")>()),
  sendEmail: async (m: { to: string; subject: string; html: string }) => {
    mail.sent.push(m);
    return { ok: true };
  },
}));

const run = process.env.DATABASE_URL ? describe : describe.skip;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

run("push notifications (DB)", () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let prisma: any, authUtils: any, lib: any, ledger: any, social: any, actions: any, authActions: any, account: any, settings: any, job: any, push: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  type Person = { id: string; name: string; email: string; token: string; device: string };
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const PASSWORD = "Notify-Me-2026!";
  const userIds: string[] = [];
  const groupIds: string[] = [];
  let seq = 0;

  // A zone where it is around midday right now, so nothing is held back
  // for the night whatever time the suite runs.
  const offset = 12 - new Date().getUTCHours();
  const midday = `Etc/GMT${offset > 0 ? `-${offset}` : offset < 0 ? `+${-offset}` : ""}`;

  interface Pushed { to: string; title: string; body: string; data: Record<string, string> }
  let pushed: Pushed[] = [];
  let reply: (m: Pushed) => unknown = () => ({ status: "ok", id: `ticket-${suffix}-${++seq}` });
  let receipts: Record<string, unknown> = {};
  let down = false;

  async function person(name: string, opts: { device?: boolean } = {}): Promise<Person> {
    const user = await prisma.user.create({
      data: {
        name, email: `notify-${name.toLowerCase()}-${++seq}-${suffix}@example.com`, emailVerifiedAt: new Date(),
        passwordHash: await authUtils.hashPassword(PASSWORD),
        notificationPreference: { create: { timeZone: midday } },
      },
    });
    userIds.push(user.id);
    const token = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(token), userId: user.id, expiresAt: authUtils.sessionExpiry() } });
    const device = `ExponentPushToken[${user.id}]`;
    if (opts.device !== false) await prisma.pushToken.create({ data: { userId: user.id, token: device, platform: "ios" } });
    return { ...user, token, device };
  }
  async function friends(a: Person, b: Person, data: Record<string, unknown> = { status: "ACCEPTED" }) {
    const [userAId, userBId] = [a.id, b.id].sort();
    await prisma.friendship.create({ data: { userAId, userBId, requestedById: a.id, ...data } });
  }
  async function group(name: string, ...members: Person[]) {
    const g = await prisma.group.create({ data: { name, members: { create: members.map((m) => ({ userId: m.id, status: "MEMBER" })) } } });
    groupIds.push(g.id);
    return g;
  }
  const me = (p: Person) => prisma.user.findUnique({ where: { id: p.id } });
  const add = async (by: Person, groupId: string | null, people: Person[], description = "Secret dinner") => {
    const body = { description, amountCents: 9000, currency: "USD", participants: people.map((p) => ({ userId: p.id })) };
    const res = groupId ? await ledger.createGroupExpense(await me(by), groupId, body) : await ledger.createFriendExpense(await me(by), body);
    return (await res.json()).expense.id as string;
  };
  const pay = async (from: Person, to: Person) =>
    (await (await ledger.createSettlement(await me(from), { fromUserId: from.id, toUserId: to.id, amountCents: 4321, currency: "USD" })).json()).settlement.id as string;
  const act = async (by: Person, id: string, action: string) => ledger.settlementAction(await me(by), id, action);
  const later = (ms: number) => new Date(Date.now() + ms);
  const flush = (ms = 31 * MINUTE) => lib.deliverDue(later(ms));
  const got = (p: Person) => pushed.filter((m) => m.to === p.device).map((m) => `${m.title} | ${m.body}`);
  const rowsOf = (p: Person) => prisma.notificationOutbox.findMany({ where: { userId: p.id }, orderBy: { createdAt: "asc" } });
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };
  const web = async (as: Person, call: Promise<unknown> | (() => Promise<unknown>)) => {
    jar.set("session", as.token);
    await (typeof call === "function" ? call() : call).catch((e: Error) => {
      if (!e.message.startsWith("NEXT_REDIRECT")) throw e;
    });
  };
  const request = (p: Person, method: string, body?: unknown, headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/v1/x", {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${p.token}`, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    authUtils = await import("../lib/auth-utils");
    lib = await import("../lib/notifications");
    ledger = await import("../lib/api-v1-ledger");
    social = await import("../lib/api-v1-social");
    account = await import("../lib/api-v1-account");
    actions = await import("../app/actions");
    authActions = await import("../app/auth-actions");
    settings = await import("../app/api/v1/notification-settings/route");
    push = await import("../app/api/v1/groups/[id]/notifications/route");
    job = await import("../app/api/cron/notifications/route");
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      if (down) throw new Error("network");
      const body = JSON.parse(init.body);
      if (url.endsWith("/getReceipts")) return Response.json({ data: receipts });
      if (!url.endsWith("/push/send")) throw new Error(`unexpected request to ${url}`);
      pushed.push(...body);
      return Response.json({ data: body.map(reply) });
    });
  }, 60_000);

  beforeEach(() => {
    process.env.PUSH_SENDING = "on";
    pushed = [];
    mail.sent = [];
    receipts = {};
    down = false;
    reply = () => ({ status: "ok", id: `ticket-${suffix}-${++seq}` });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    delete process.env.PUSH_SENDING;
    await prisma.pushTicket.deleteMany({ where: { id: { contains: suffix } } });
    await prisma.activity.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { subjectId: { in: userIds } }] } });
    await prisma.group.deleteMany({ where: { id: { in: groupIds } } });
    await prisma.expense.deleteMany({ where: { paidById: { in: userIds } } });
    await prisma.loginAttempt.deleteMany({ where: { email: { contains: suffix } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  it("does nothing at all until sending is switched on, or for people without the app", async () => {
    const [sam, ana, bo] = [await person("Sam"), await person("Ana"), await person("Bo", { device: false })];
    await friends(sam, ana);
    await friends(sam, bo);
    process.env.PUSH_SENDING = "";
    await pay(sam, ana);
    expect(await rowsOf(ana)).toHaveLength(0);
    process.env.PUSH_SENDING = "on";
    await pay(sam, bo);
    expect(await rowsOf(bo)).toHaveLength(0);
    expect(pushed).toHaveLength(0);
  }, 60_000);

  it("friend request and answer, from the app and from the website", async () => {
    const [sam, ana] = [await person("Sam"), await person("Ana")];
    await social.addFriend(await me(sam), ana.email, new Headers());
    expect(got(ana)).toEqual(["New friend request | Sam wants to split expenses with you."]);
    expect(pushed[0].data).toEqual({ type: "friend_request", friendId: sam.id });
    await web(ana, () => actions.acceptFriendForm(form({ friendId: sam.id })));
    expect(got(sam)).toEqual(["Friend request accepted | Ana accepted your friend request."]);
    expect(got(ana)).toHaveLength(1); // never about your own actions
  }, 60_000);

  it("the same request cannot ring twice in a day", async () => {
    const [sam, ana] = [await person("Sam"), await person("Ana")];
    for (let i = 0; i < 3; i++) {
      await social.addFriend(await me(sam), ana.email, new Headers());
      await social.friendAction(await me(sam), ana.id, "cancel");
    }
    expect(got(ana)).toHaveLength(1);
  }, 60_000);

  it("group invitation and its answer; a suppressed one stays secret", async () => {
    const [sam, ana, cy] = [await person("Sam"), await person("Ana"), await person("Cy")];
    await friends(cy, sam, { status: "BLOCKED", blockedById: cy.id });
    const res = await social.createGroup(await me(sam), { name: "Tokyo Trip", inviteEmails: [ana.email, cy.email] }, new Headers());
    const groupId = (await res.json()).group.id;
    groupIds.push(groupId);
    expect(got(ana)).toEqual(["Group invitation | Sam invited you to Tokyo Trip."]);
    expect(await rowsOf(cy)).toHaveLength(0);
    await social.acceptGroupInvite(await me(ana), groupId);
    expect(got(sam)).toEqual(["Tokyo Trip | Ana accepted your invitation and joined."]);
  }, 60_000);

  it("expenses in a group arrive together, half an hour later, without amounts or descriptions", async () => {
    const [sam, ana, bo, cy] = [await person("Sam"), await person("Ana"), await person("Bo"), await person("Cy")];
    const g = await group("Tokyo Trip", sam, ana, bo, cy);
    await add(sam, g.id, [sam, ana]);
    const second = await add(sam, g.id, [sam, ana]);
    await add(bo, g.id, [bo, ana]);
    await ledger.patchExpense(await me(sam), second, { amountCents: 5000, participants: [{ userId: sam.id }, { userId: ana.id }] });
    expect(pushed).toHaveLength(0);
    await flush(29 * MINUTE);
    expect(got(ana)).toHaveLength(0);
    await flush();
    expect(got(ana)).toEqual(["Tokyo Trip | Sam and Bo added 3 expenses."]);
    expect(got(sam)).toHaveLength(0);
    expect(got(cy)).toHaveLength(0); // in the group, not in the split
    expect(got(ana).join()).not.toMatch(/Secret|90|50|@example/);
    // One push counts once toward the daily cap.
    expect((await rowsOf(ana)).map((r: { outcome: string }) => r.outcome).sort()).toEqual(["merged", "merged", "merged", "sent"]);
  }, 60_000);

  it("an expense deleted before the batch goes out is never mentioned; being taken off one is", async () => {
    const [sam, ana, bo] = [await person("Sam"), await person("Ana"), await person("Bo")];
    const g = await group("Flat", sam, ana, bo);
    const gone = await add(sam, g.id, [sam, ana]);
    await ledger.deleteExpense(await me(sam), gone);
    const moved = await add(sam, g.id, [sam, bo]);
    await flush();
    expect(got(ana)).toHaveLength(0);
    pushed = [];
    await ledger.patchExpense(await me(sam), moved, { participants: [{ userId: sam.id }, { userId: ana.id }] });
    await flush();
    expect(got(bo)).toEqual(["Flat | Sam changed an expense."]);
    expect(got(ana)).toEqual(["Flat | Sam changed an expense."]);
  }, 60_000);

  it("friend expenses name the friend; a stranger's unanswered request cannot be used to reach you", async () => {
    const [sam, ana, eve] = [await person("Sam"), await person("Ana"), await person("Eve")];
    await friends(sam, ana);
    await friends(eve, ana, { status: "PENDING" });
    await add(sam, null, [sam, ana]);
    await add(eve, null, [eve, ana]);
    await pay(eve, ana);
    await flush();
    expect(got(ana)).toEqual(["Shared expenses | Sam added an expense with you."]);
  }, 60_000);

  it("a payment: recorded, confirmed, asked to void, agreed", async () => {
    const [sam, ana] = [await person("Sam"), await person("Ana")];
    await friends(sam, ana);
    const id = await pay(sam, ana);
    expect(got(ana)).toEqual(["Payment to confirm | Sam recorded a payment with you."]);
    expect(pushed[0].data).toEqual({ type: "payment", settlementId: id, friendId: sam.id });
    await act(ana, id, "confirm");
    await act(sam, id, "void");
    await act(ana, id, "confirm-void");
    expect(got(sam)).toEqual([
      "Payment confirmed | Ana confirmed the payment you recorded.",
      "Payment voided | Ana agreed to void the payment.",
    ]);
    expect(got(ana).slice(1)).toEqual(["Request to void a payment | Sam asked to void a payment you both confirmed."]);
    expect([...got(sam), ...got(ana)].join()).not.toContain("43");
  }, 60_000);

  it("a payment rejected, a void declined, and a void withdrawn quietly (website)", async () => {
    const [sam, ana] = [await person("Sam"), await person("Ana")];
    await friends(sam, ana);
    const a = await pay(sam, ana);
    await web(ana, () => actions.rejectSettlementForm(form({ settlementId: a, back: "/dashboard" })));
    expect(got(sam)).toEqual(["Payment rejected | Ana rejected the payment you recorded."]);
    const b = await pay(sam, ana);
    await web(ana, () => actions.confirmSettlementForm(form({ settlementId: b, back: "/dashboard" })));
    await web(sam, () => actions.voidSettlementForm(form({ settlementId: b, back: "/dashboard" })));
    await web(ana, () => actions.rejectVoidSettlementForm(form({ settlementId: b, back: "/dashboard" })));
    expect(got(sam).at(-1)).toBe("Payment kept | Ana declined to void the payment.");
    pushed = [];
    await web(sam, () => actions.voidSettlementForm(form({ settlementId: b, back: "/dashboard" })));
    await web(sam, () => actions.rejectVoidSettlementForm(form({ settlementId: b, back: "/dashboard" })));
    expect(got(ana).filter((t) => t.includes("Payment kept"))).toHaveLength(0);
  }, 60_000);

  it("settling several scopes at once on the website is one notification", async () => {
    const [sam, ana] = [await person("Sam"), await person("Ana")];
    await friends(sam, ana);
    const g = await group("Flat", sam, ana);
    await add(ana, g.id, [sam, ana]);
    await add(ana, null, [sam, ana]);
    await web(sam, () => actions.recordSettlementForm(form({
      fromUserId: sam.id, toUserId: ana.id, amount: "90.00", currency: "USD", scope: "everything", back: "/dashboard",
    })));
    expect(await prisma.settlement.count({ where: { fromUserId: sam.id, toUserId: ana.id } })).toBe(2);
    expect(got(ana)).toEqual(["Payment to confirm | Sam recorded 2 payments with you."]);
  }, 60_000);

  it("one reminder after three days, only while it is still waiting", async () => {
    const [sam, ana, bo] = [await person("Sam"), await person("Ana"), await person("Bo")];
    await friends(sam, ana);
    await friends(sam, bo);
    await pay(sam, ana);
    const answered = await pay(sam, bo);
    await act(bo, answered, "confirm");
    pushed = [];
    await flush(71 * HOUR);
    expect([...got(ana), ...got(bo)]).toHaveLength(0);
    await flush(73 * HOUR);
    expect(got(ana)).toEqual(["Still waiting for you | Sam needs you to confirm a payment."]);
    expect(got(bo)).toHaveLength(0);
    pushed = [];
    await flush(97 * HOUR);
    expect([...got(ana), ...got(bo)]).toHaveLength(0);
  }, 60_000);

  it("switches, a muted group and a block are all respected at the last moment", async () => {
    const [sam, ana, bo, cy] = [await person("Sam"), await person("Ana"), await person("Bo"), await person("Cy")];
    const g = await group("Loud group", sam, ana, bo, cy);
    await add(sam, g.id, [sam, ana, bo, cy]);
    expect((await settings.PATCH(request(ana, "PATCH", { expenses: false }))).status).toBe(200);
    const mute = await push.PUT(request(bo, "PUT", { muted: true }), { params: Promise.resolve({ id: g.id }) });
    expect(await mute.json()).toEqual({ groupId: g.id, muted: true });
    await friends(cy, sam, { status: "BLOCKED", blockedById: cy.id });
    await flush();
    expect(pushed.filter((m) => [ana, bo, cy].some((p) => p.device === m.to))).toHaveLength(0);
    // Turned off means not even queued next time.
    await add(sam, g.id, [sam, ana]);
    expect(await rowsOf(ana)).toHaveLength(1);
    // A muted group still lets a payment through.
    await ledger.createSettlement(await me(sam), { fromUserId: sam.id, toUserId: bo.id, amountCents: 100, currency: "USD", groupId: g.id });
    expect(got(bo)).toEqual(["Payment to confirm | Sam recorded a payment with you."]);
  }, 60_000);

  it("holds everything overnight and sends it in the morning", async () => {
    const [sam, ana] = [await person("Sam"), await person("Ana")];
    await friends(sam, ana);
    const id = (await prisma.settlement.create({
      data: { fromUserId: sam.id, toUserId: ana.id, amountInCents: 1, status: "PENDING", recordedById: sam.id },
    })).id;
    await prisma.notificationPreference.update({ where: { userId: ana.id }, data: { timeZone: "America/Phoenix" } });
    const night = new Date("2027-02-10T07:00:00Z"); // midnight
    await lib.queue([{ kind: "payment_recorded", to: [ana.id], actorId: sam.id, subjectId: id }], night);
    // Even a row that is somehow due at night waits, and is not used up.
    await prisma.notificationOutbox.updateMany({ where: { userId: ana.id, kind: "payment_recorded" }, data: { sendAfter: night } });
    await lib.deliverDue(night);
    expect(got(ana)).toHaveLength(0);
    const held = (await rowsOf(ana)).find((r: { kind: string }) => r.kind === "payment_recorded");
    expect(held).toMatchObject({ claimedAt: null, attempts: 0, finishedAt: null, sendAfter: new Date("2027-02-10T15:00:00Z") });
    await lib.deliverDue(new Date("2027-02-10T15:00:00Z"));
    expect(got(ana)).toEqual(["Payment to confirm | Sam recorded a payment with you."]);
  }, 60_000);

  it("monthly balances: once a month, a count and no figures, silent when settled up", async () => {
    const [sam, ana, bo] = [await person("Sam"), await person("Ana"), await person("Bo")];
    await friends(sam, ana);
    process.env.PUSH_SENDING = "";
    await add(sam, null, [sam, ana]);
    process.env.PUSH_SENDING = "on";
    for (const p of [sam, ana, bo]) await prisma.notificationPreference.update({ where: { userId: p.id }, data: { timeZone: "UTC" } });
    const first = new Date("2027-03-01T17:00:00Z");
    await lib.queueMonthly(first);
    await lib.queueMonthly(new Date("2027-03-02T17:00:00Z"));
    await lib.deliverDue(first);
    await lib.deliverDue(new Date("2027-03-02T17:00:00Z"));
    expect(got(ana)).toEqual(["Your monthly balances | You have an open balance with 1 person."]);
    expect(got(sam)).toHaveLength(1);
    expect(got(bo)).toHaveLength(0);
  }, 60_000);

  it("two runs at the same moment send once", async () => {
    const [sam, ana] = [await person("Sam"), await person("Ana")];
    const g = await group("Flat", sam, ana);
    await add(sam, g.id, [sam, ana]);
    const at = later(31 * MINUTE);
    await Promise.all([1, 2, 3, 4].map(() => lib.deliverDue(at)));
    expect(got(ana)).toHaveLength(1);
  }, 60_000);

  it("keeps trying through an outage, then gives up; forgets uninstalled apps", async () => {
    const [sam, ana, bo, cy] = [await person("Sam"), await person("Ana"), await person("Bo"), await person("Cy")];
    for (const p of [ana, bo, cy]) await friends(sam, p);
    down = true;
    await pay(sam, ana);
    // Not by position: a payment and its reminder are queued together.
    const recorded = async (p: Person) => (await rowsOf(p)).find((r: { kind: string }) => r.kind === "payment_recorded");
    expect(await recorded(ana)).toMatchObject({ finishedAt: null, claimedAt: null, attempts: 1 });
    down = false;
    await flush(16 * MINUTE);
    expect(got(ana)).toHaveLength(1);
    expect(await recorded(ana)).toMatchObject({ outcome: "sent", attempts: 2 });

    down = true;
    await pay(sam, bo);
    for (let i = 1; i <= 5; i++) await flush(i * 16 * MINUTE);
    expect(await recorded(bo)).toMatchObject({ outcome: "failed", attempts: 5 });

    down = false;
    reply = () => ({ status: "error", details: { error: "DeviceNotRegistered" } });
    await pay(sam, cy);
    expect(await prisma.pushToken.count({ where: { userId: cy.id } })).toBe(0);
    // The same news can arrive later, in a receipt.
    const ticket = await prisma.pushTicket.findFirst({ where: { token: ana.device } });
    receipts = { [ticket.id]: { status: "error", details: { error: "DeviceNotRegistered" } } };
    await lib.checkReceipts(later(20 * MINUTE));
    expect(await prisma.pushToken.count({ where: { userId: ana.id } })).toBe(0);
  }, 60_000);

  it("no more than 20 a day", async () => {
    const [sam, ana] = [await person("Sam"), await person("Ana")];
    await friends(sam, ana);
    await prisma.notificationOutbox.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({ userId: ana.id, kind: "group_joined", dedupeKey: `x${i}`, sendAfter: new Date(), finishedAt: new Date(), outcome: "sent" })),
    });
    await pay(sam, ana);
    expect(got(ana)).toHaveLength(0);
  }, 60_000);

  it("password changes reach the inbox and the phone, then sign the phone out of push", async () => {
    const [ana, bo, cy] = [await person("Ana"), await person("Bo"), await person("Cy")];
    await prisma.notificationPreference.update({ where: { userId: ana.id }, data: { friends: false, payments: false, expenses: false, monthly: false } });
    await web(ana, () => authActions.changePasswordAction(form({ currentPassword: PASSWORD, newPassword: "Another-Pass-2026!" })));
    expect(got(ana)).toEqual(["Password changed | Your SplitMojo password was changed. If this wasn't you, reset it now."]);
    expect(mail.sent.map((m) => [m.to, m.subject])).toEqual([[ana.email, "Your SplitMojo password was changed"]]);
    expect(mail.sent[0].html).toContain("/forgot-password");
    expect(mail.sent[0].html).not.toContain("you can ignore this email");
    expect(await prisma.pushToken.count({ where: { userId: ana.id } })).toBe(0);

    // From the app, with push switched off: the email still goes.
    process.env.PUSH_SENDING = "";
    const res = await account.changePasswordResponse(request(bo, "POST", { currentPassword: PASSWORD, newPassword: "Another-Pass-2026!" }));
    expect(res.status).toBe(200);
    expect(got(bo)).toHaveLength(0);
    expect(mail.sent.at(-1)!.to).toBe(bo.email);
    expect(await prisma.pushToken.count({ where: { userId: bo.id } })).toBe(0);

    // A reset link: same notice. A first password is not a change.
    for (const [first, expected] of [[false, 1], [true, 0]] as const) {
      mail.sent = [];
      if (first) await prisma.user.update({ where: { id: cy.id }, data: { passwordHash: null } });
      const raw = `reset-${first}-${suffix}`;
      await prisma.passwordResetToken.create({ data: { userId: cy.id, tokenHash: authUtils.hashToken(raw), expiresAt: later(HOUR) } });
      const reset = await account.resetPasswordResponse(request(cy, "POST", { token: raw, password: "Reset-Pass-2026!" }));
      expect(reset.status).toBe(200);
      expect(mail.sent).toHaveLength(expected);
    }
  }, 60_000);

  it("settings: defaults, changes, validation, and the zone comes from the phone", async () => {
    const ana = await person("Ana", { device: false });
    await prisma.notificationPreference.delete({ where: { userId: ana.id } });
    const read = async () => (await settings.GET(request(ana, "GET"))).json();
    expect(await read()).toEqual({ available: true, friends: true, payments: true, expenses: true, monthly: true, mutedGroupIds: [] });
    expect(await (await settings.PATCH(request(ana, "PATCH", { monthly: false }))).json()).toMatchObject({ monthly: false, expenses: true });
    for (const bad of [{}, { monthly: "no" }, { security: false }, { userId: "x", monthly: true }]) {
      expect((await settings.PATCH(request(ana, "PATCH", bad))).status).toBe(400);
    }
    expect((await settings.GET(new Request("http://localhost/x"))).status).toBe(401);
    const other = await group("Not yours", await person("Sam"));
    const res = await push.PUT(request(ana, "PUT", { muted: true }), { params: Promise.resolve({ id: other.id }) });
    expect(res.status).toBe(404);
    const register = (zone: string) =>
      account.registerPushTokenResponse(request(ana, "POST", { token: ana.device, platform: "ios" }, { "x-time-zone": zone }));
    expect((await register("Asia/Tokyo")).status).toBe(200);
    expect((await register("nonsense")).status).toBe(200);
    expect(await prisma.notificationPreference.findUnique({ where: { userId: ana.id } })).toMatchObject({ timeZone: "Asia/Tokyo", monthly: false });
  }, 60_000);

  it("deleting an account leaves nothing behind", async () => {
    const [sam, ana] = [await person("Sam"), await person("Ana")];
    const g = await group("Flat", sam, ana);
    await add(sam, g.id, [sam, ana]);
    await add(ana, g.id, [sam, ana]);
    await prisma.notificationGroupMute.create({ data: { userId: ana.id, groupId: "x" } });
    const { deleteOwnAccount } = await import("../lib/account-deletion");
    expect(await deleteOwnAccount((await me(ana)) as never, PASSWORD, "198.51.100.9")).toEqual({ deleted: true });
    expect(await prisma.notificationOutbox.count({ where: { OR: [{ userId: ana.id }, { actorId: ana.id }] } })).toBe(0);
    expect(await prisma.notificationPreference.count({ where: { userId: ana.id } })).toBe(0);
    expect(await prisma.notificationGroupMute.count({ where: { userId: ana.id } })).toBe(0);
  }, 60_000);

  it("the job needs its secret and reports what it did", async () => {
    const before = process.env.CRON_SECRET;
    const call = (auth?: string) => job.GET(new Request("http://localhost/api/cron/notifications", { headers: auth ? { authorization: auth } : {} }));
    delete process.env.CRON_SECRET;
    expect((await call()).status).toBe(503);
    process.env.CRON_SECRET = "s3cret";
    expect((await call("Bearer nope")).status).toBe(401);
    process.env.PUSH_SENDING = "";
    expect(await (await call("Bearer s3cret")).json()).toEqual({ ok: true, enabled: false });
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  });

  it("a failure in here never reaches the person using the site", async () => {
    const [sam, ana] = [await person("Sam"), await person("Ana")];
    await friends(sam, ana);
    const broken = vi.spyOn(prisma.notificationOutbox, "createMany").mockRejectedValueOnce(new Error("no such table"));
    const res = await ledger.createSettlement(await me(sam), { fromUserId: sam.id, toUserId: ana.id, amountCents: 100, currency: "USD" });
    expect(res.status).toBe(201);
    broken.mockRestore();
  }, 60_000);
});
