import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// #347: idempotent expense/settlement creation. Repeated clicks on a
// slow connection (or a retry after a lost response) must record
// exactly one row: the form instance / API request carries one key,
// the server stores it with the created row under a unique
// constraint, same key + same payload replays the original, same key
// + different payload is a readable conflict. Runs against
// splitmojo_test via the guarded runner; teardown leaves zero residue.
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^[\"']|[\"']$/g, "");
}
const jar = new Map<string, string>();
(globalThis as Record<string, unknown>).__cookieJar = jar;

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const v = (globalThis as Record<string, unknown>).__cookieJar as Map<string, string>;
      const value = v.get(name);
      return value ? { name, value } : undefined;
    },
    set: (name: string, value: string) => { ((globalThis as Record<string, unknown>).__cookieJar as Map<string, string>).set(name, value); },
    delete: (name: string) => { ((globalThis as Record<string, unknown>).__cookieJar as Map<string, string>).delete(name); },
  }),
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.99" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
vi.mock("../lib/mail", () => ({
  sendEmail: async () => ({ ok: true }),
  getAppUrl: () => "http://localhost:3000",
  verificationEmailHtml: () => "verify",
  existingAccountEmailHtml: () => "existing",
  resetEmailHtml: () => "reset",
  deviceCodeEmailHtml: (code: string) => code,
  newSigninAlertEmailHtml: () => "alert",
  friendInviteEmailHtml: () => "invite",
  friendRequestEmailHtml: () => "request",
  groupInviteEmailHtml: () => "group invite",
}));
vi.mock("../lib/storage", () => ({
  storage: {
    save: async (fileName: string, data: Buffer) => ({
      filePath: `mock://${Date.now()}-${Math.random()}-${fileName}`,
      fileSizeBytes: BigInt(data.byteLength),
    }),
    remove: async () => {},
    read: async () => null,
  },
}));

describe("idempotency primitives (pure)", () => {
  it("normalizes keys: absent is null, malformed throws", async () => {
    const { parseIdempotencyKey, IdempotencyKeyInvalidError } = await import("../lib/idempotency");
    expect(parseIdempotencyKey(null)).toBeNull();
    expect(parseIdempotencyKey("")).toBeNull();
    expect(parseIdempotencyKey("  ")).toBeNull();
    expect(parseIdempotencyKey(" 12345678-abcd ")).toBe("12345678-abcd");
    expect(() => parseIdempotencyKey("short")).toThrow(IdempotencyKeyInvalidError);
    expect(() => parseIdempotencyKey("has spaces in it ok")).toThrow(IdempotencyKeyInvalidError);
    expect(() => parseIdempotencyKey("x".repeat(129))).toThrow(IdempotencyKeyInvalidError);
  });

  it("payload hash is canonical over key order", async () => {
    const { payloadHash } = await import("../lib/idempotency");
    expect(payloadHash({ a: 1, b: { c: [1, 2], d: "x" } }))
      .toBe(payloadHash({ b: { d: "x", c: [1, 2] }, a: 1 }));
    expect(payloadHash({ a: 1 })).not.toBe(payloadHash({ a: 2 }));
  });

  it("create forms disable Save while pending and carry one key per instance", () => {
    const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
    const submit = read("../components/SubmitButton.tsx");
    expect(submit).toContain("useFormStatus");
    expect(submit).toContain("disabled={pending || disabled}");
    for (const form of ["../components/AddExpenseForm.tsx", "../components/GroupExpenseForm.tsx"]) {
      const source = read(form);
      expect(source).toContain("<IdempotencyKeyField />");
      expect(source).toContain("<SubmitButton");
    }
    expect(read("../components/EditExpenseForm.tsx")).toContain("<SubmitButton");
    expect(read("../components/SettleRitual.tsx")).toContain("<IdempotencyKeyField />");
    const field = read("../components/IdempotencyKeyField.tsx");
    expect(field).toContain("crypto.randomUUID()");
    expect(field).toContain('name="idempotencyKey"');
  });
});

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(600, 7),
]);

run("idempotent creates (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let createExpenseRoute: any, groupExpenseRoute: any, createSettlementRoute: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let userA: any, userB: any, group: any;
  let tokenA = "";
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const key = (tag: string) => `idem-${suffix}-${tag}`;
  const form = (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      if (Array.isArray(v)) v.forEach((x) => fd.append(k, x));
      else fd.set(k, v);
    }
    return fd;
  };
  const expenseForm = (tag: string, idempotencyKey?: string, extra: Record<string, string | string[]> = {}) =>
    form({
      context: "friends", description: `Idem ${tag} ${suffix}`, amount: "20.00", currency: "USD",
      paidById: userA.id, participantIds: [userA.id, userB.id], mode: "equal", date: "2026-12-31",
      ...(idempotencyKey ? { idempotencyKey } : {}),
      ...extra,
    });
  const countExpenses = (tag: string) =>
    prisma.expense.count({ where: { description: `Idem ${tag} ${suffix}` } });
  const apiReq = (body: unknown, headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/v1/expenses", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tokenA}`, ...headers },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    authUtils = await import("../lib/auth-utils");
    createExpenseRoute = (await import("../app/api/v1/expenses/route")).POST;
    groupExpenseRoute = (await import("../app/api/v1/groups/[id]/expenses/route")).POST;
    createSettlementRoute = (await import("../app/api/v1/settlements/route")).POST;
    userA = await prisma.user.create({ data: { name: "Idem A", email: `idem-a-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    userB = await prisma.user.create({ data: { name: "Idem B", email: `idem-b-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    tokenA = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(tokenA), userId: userA.id, expiresAt: authUtils.sessionExpiry() } });
    jar.set("session", tokenA);
    const [a, b] = userA.id < userB.id ? [userA.id, userB.id] : [userB.id, userA.id];
    await prisma.friendship.create({ data: { userAId: a, userBId: b, status: "ACCEPTED", requestedById: userA.id } });
    group = await prisma.group.create({ data: { name: `Idem Group ${suffix}` } });
    await prisma.groupMember.createMany({
      data: [
        { userId: userA.id, groupId: group.id, status: "MEMBER" },
        { userId: userB.id, groupId: group.id, status: "MEMBER" },
      ],
    });
  }, 60000);

  afterAll(async () => {
    const ids = [userA.id, userB.id];
    const exps = await prisma.expense.findMany({
      where: { OR: [{ paidById: { in: ids } }, { splits: { some: { userId: { in: ids } } } }] },
      select: { id: true, receiptId: true },
    }).catch(() => []);
    const expIds = exps.map((e: { id: string }) => e.id);
    if (expIds.length) {
      await prisma.expenseItem.deleteMany({ where: { expenseId: { in: expIds } } }).catch(() => {});
      await prisma.expenseSplit.deleteMany({ where: { expenseId: { in: expIds } } }).catch(() => {});
      await prisma.expense.deleteMany({ where: { id: { in: expIds } } }).catch(() => {});
      const receiptIds = exps.map((e: { receiptId: string | null }) => e.receiptId).filter(Boolean);
      if (receiptIds.length) await prisma.receipt.deleteMany({ where: { id: { in: receiptIds } } }).catch(() => {});
    }
    await prisma.settlement.deleteMany({ where: { OR: [{ fromUserId: { in: ids } }, { toUserId: { in: ids } }] } }).catch(() => {});
    await prisma.activity.deleteMany({ where: { OR: [{ userId: { in: ids } }, { subjectId: { in: ids } }] } }).catch(() => {});
    await prisma.notificationOutbox.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.group.deleteMany({ where: { id: group.id } }).catch(() => {});
    await prisma.friendship.deleteMany({ where: { OR: [{ userAId: { in: ids } }, { userBId: { in: ids } }] } }).catch(() => {});
    await prisma.session.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    // Idempotency records cascade with the user.
    await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("web: concurrent duplicate submits create exactly one expense", async () => {
    const results = await Promise.allSettled([
      actions.addExpenseForm(expenseForm("concurrent", key("concurrent"))),
      actions.addExpenseForm(expenseForm("concurrent", key("concurrent"))),
      actions.addExpenseForm(expenseForm("concurrent", key("concurrent"))),
    ]);
    // Every submit ends as a success redirect; none errors.
    for (const r of results) {
      expect(r.status).toBe("rejected");
      expect((r as PromiseRejectedResult).reason.message).toMatch(/NEXT_REDIRECT \/dashboard/);
    }
    expect(await countExpenses("concurrent")).toBe(1);
    const expense = await prisma.expense.findFirst({
      where: { description: `Idem concurrent ${suffix}` },
      include: { splits: true },
    });
    expect(expense.splits).toHaveLength(2);
    expect(await prisma.activity.count({
      where: { userId: userA.id, type: "expense_added", message: { contains: `Idem concurrent ${suffix}` } },
    })).toBe(1);
  }, 30000);

  it("web: sequential retry replays; different key and no key still create", async () => {
    await expect(actions.addExpenseForm(expenseForm("retry", key("retry"))))
      .rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    await expect(actions.addExpenseForm(expenseForm("retry", key("retry"))))
      .rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    expect(await countExpenses("retry")).toBe(1);
    // A legitimately identical expense under a fresh key is allowed.
    await expect(actions.addExpenseForm(expenseForm("retry", key("retry-2"))))
      .rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    expect(await countExpenses("retry")).toBe(2);
    // No key (older/no-JS form) keeps the previous behavior.
    await expect(actions.addExpenseForm(expenseForm("retry")))
      .rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    expect(await countExpenses("retry")).toBe(3);
  }, 30000);

  it("web: same key with a different payload is a readable conflict", async () => {
    await expect(actions.addExpenseForm(expenseForm("conflict", key("conflict"))))
      .rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    await expect(actions.addExpenseForm(expenseForm("conflict", key("conflict"), { amount: "25.00" })))
      .rejects.toThrow(/duplicate_submit_conflict/);
    expect(await countExpenses("conflict")).toBe(1);
  }, 30000);

  it("web: a validation error does not burn the key — corrected resubmit succeeds", async () => {
    const exact = {
      mode: "exact",
      [`exact_${userA.id}`]: "5.00",
      [`exact_${userB.id}`]: "4.00",
    };
    await expect(actions.addExpenseForm(expenseForm("fixup", key("fixup"), exact)))
      .rejects.toThrow(/expense_invalid/);
    expect(await countExpenses("fixup")).toBe(0);
    await expect(actions.addExpenseForm(expenseForm("fixup", key("fixup"), {
      ...exact,
      [`exact_${userB.id}`]: "15.00",
    }))).rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    expect(await countExpenses("fixup")).toBe(1);
  }, 30000);

  it("web: group form duplicate submits create one group expense", async () => {
    const groupForm = () => form({
      groupId: group.id, description: `Idem group ${suffix}`, amount: "30.00", currency: "USD",
      paidById: userA.id, participantIds: [userA.id, userB.id], mode: "equal",
      idempotencyKey: key("group"),
    });
    const results = await Promise.allSettled([
      actions.addGroupExpenseForm(groupForm()),
      actions.addGroupExpenseForm(groupForm()),
    ]);
    for (const r of results) {
      expect(r.status).toBe("rejected");
      expect((r as PromiseRejectedResult).reason.message).toMatch(/NEXT_REDIRECT \/groups\//);
    }
    expect(await prisma.expense.count({ where: { groupId: group.id, description: `Idem group ${suffix}` } })).toBe(1);
  }, 30000);

  it("web: scan items and receipt are not duplicated on retry", async () => {
    const scanForm = () => {
      const fd = expenseForm("scan", key("scan"), {
        amount: "30.00",
        useItemSplit: "1",
        scannedItems: JSON.stringify([
          { description: "Latte", amountInCents: 600, assignedToUserIds: [userB.id] },
          { description: "Sandwich", amountInCents: 1400, assignedToUserIds: [] },
        ]),
      });
      fd.set("receipt", new File([PNG], "receipt.png", { type: "image/png" }));
      return fd;
    };
    await expect(actions.addExpenseForm(scanForm())).rejects.toThrow(/scan_items_saved/);
    await expect(actions.addExpenseForm(scanForm())).rejects.toThrow(/scan_items_saved/);
    const expenses = await prisma.expense.findMany({
      where: { description: `Idem scan ${suffix}` },
      include: { items: true },
    });
    expect(expenses).toHaveLength(1);
    expect(expenses[0].items).toHaveLength(2);
    expect(expenses[0].receiptId).toBeTruthy();
    const me = await prisma.user.findUnique({ where: { id: userA.id } });
    // Quota charged exactly once, for the one stored receipt.
    expect(me.receiptStorageUsedBytes).toBe(BigInt(PNG.byteLength));
  }, 30000);

  it("web: edit double-submit writes one activity line; unchanged edit writes none", async () => {
    await expect(actions.addExpenseForm(expenseForm("edit", key("edit"))))
      .rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    const expense = await prisma.expense.findFirst({ where: { description: `Idem edit ${suffix}` } });
    const editForm = (description: string) => form({
      expenseId: expense.id, description, amount: "20.00", currency: "USD",
      paidById: userA.id, participantIds: [userA.id, userB.id], mode: "equal",
      date: "2026-12-31", category: "General", notes: "",
    });
    // Unchanged resubmit: quiet success, no activity.
    await expect(actions.editExpenseForm(editForm(`Idem edit ${suffix}`)))
      .rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    // A real change submitted twice: one activity line.
    await expect(actions.editExpenseForm(editForm(`Idem edited ${suffix}`)))
      .rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    await expect(actions.editExpenseForm(editForm(`Idem edited ${suffix}`)))
      .rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    expect(await prisma.activity.count({
      where: { userId: userA.id, type: "expense_edited", message: { contains: `Idem edited ${suffix}` } },
    })).toBe(1);
  }, 30000);

  it("web: settlement duplicate submits record one pending settlement", async () => {
    const settleForm = (amount: string) => form({
      fromUserId: userA.id, toUserId: userB.id, amount, currency: "USD",
      back: "/dashboard", idempotencyKey: key("settle-web"),
    });
    const results = await Promise.allSettled([
      actions.recordSettlementForm(settleForm("7.00")),
      actions.recordSettlementForm(settleForm("7.00")),
    ]);
    for (const r of results) {
      expect(r.status).toBe("rejected");
      expect((r as PromiseRejectedResult).reason.message).toMatch(/settlement_recorded/);
    }
    await expect(actions.recordSettlementForm(settleForm("7.00")))
      .rejects.toThrow(/settlement_recorded/);
    expect(await prisma.settlement.count({
      where: { recordedById: userA.id, fromUserId: userA.id, toUserId: userB.id, amountInCents: 700 },
    })).toBe(1);
    // Same key, different amount: readable conflict, nothing recorded.
    await expect(actions.recordSettlementForm(settleForm("8.00")))
      .rejects.toThrow(/duplicate_submit_conflict/);
    expect(await prisma.settlement.count({
      where: { recordedById: userA.id, amountInCents: 800 },
    })).toBe(0);
  }, 30000);

  it("api: Idempotency-Key header replays with 200 and the replay header", async () => {
    const body = {
      description: `Idem api ${suffix}`, amountCents: 2000, currency: "USD",
      paidById: userA.id, participants: [{ userId: userA.id }, { userId: userB.id }],
      items: [{ description: "Latte", amountCents: 600, assignedToUserIds: [userB.id] }],
    };
    const [first, second] = await Promise.all([
      createExpenseRoute(apiReq(body, { "idempotency-key": key("api") })),
      createExpenseRoute(apiReq(body, { "idempotency-key": key("api") })),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    const firstBody = await first.json();
    const secondBody = await second.json();
    expect(firstBody.expense.id).toBe(secondBody.expense.id);
    const replay = first.status === 200 ? first : second;
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(await countExpenses("api")).toBe(1);
    const expense = await prisma.expense.findFirst({
      where: { description: `Idem api ${suffix}` },
      include: { items: true },
    });
    expect(expense.items).toHaveLength(1);

    // Sequential retry also replays; a changed payload conflicts.
    const retry = await createExpenseRoute(apiReq(body, { "idempotency-key": key("api") }));
    expect(retry.status).toBe(200);
    expect((await retry.json()).expense.id).toBe(firstBody.expense.id);
    const conflict = await createExpenseRoute(
      apiReq({ ...body, amountCents: 2500 }, { "idempotency-key": key("api") }),
    );
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe("idempotency_conflict");
    expect(await countExpenses("api")).toBe(1);
  }, 30000);

  it("api: body idempotencyKey works; header/body mismatch and bad keys are 400", async () => {
    const body = {
      description: `Idem apibody ${suffix}`, amountCents: 1000, currency: "USD",
      participants: [{ userId: userA.id }, { userId: userB.id }],
      idempotencyKey: key("api-body"),
    };
    const first = await createExpenseRoute(apiReq(body));
    expect(first.status).toBe(201);
    const retry = await createExpenseRoute(apiReq(body));
    expect(retry.status).toBe(200);
    expect((await retry.json()).expense.id).toBe((await first.json()).expense.id);
    expect(await countExpenses("apibody")).toBe(1);

    const mismatch = await createExpenseRoute(
      apiReq(body, { "idempotency-key": key("api-other") }),
    );
    expect(mismatch.status).toBe(400);
    const malformed = await createExpenseRoute(
      apiReq({ ...body, idempotencyKey: undefined }, { "idempotency-key": "bad key!" }),
    );
    expect(malformed.status).toBe(400);
    // No key at all: previous behavior, a second identical create lands.
    const unkeyed = { ...body, idempotencyKey: undefined };
    expect((await createExpenseRoute(apiReq(unkeyed))).status).toBe(201);
    expect(await countExpenses("apibody")).toBe(2);
  }, 30000);

  it("api: group expense and settlement creates are idempotent too", async () => {
    const groupBody = {
      description: `Idem apigroup ${suffix}`, amountCents: 3000, currency: "USD",
      participants: [{ userId: userA.id }, { userId: userB.id }],
    };
    const groupReq = () => new Request(`http://localhost/api/v1/groups/${group.id}/expenses`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
        "idempotency-key": key("api-group"),
      },
      body: JSON.stringify(groupBody),
    });
    const ctx = { params: Promise.resolve({ id: group.id }) };
    const g1 = await groupExpenseRoute(groupReq(), ctx);
    const g2 = await groupExpenseRoute(groupReq(), ctx);
    expect(g1.status).toBe(201);
    expect(g2.status).toBe(200);
    expect((await g2.json()).expense.id).toBe((await g1.json()).expense.id);
    expect(await prisma.expense.count({ where: { groupId: group.id, description: `Idem apigroup ${suffix}` } })).toBe(1);

    const settleBody = {
      fromUserId: userA.id, toUserId: userB.id, amountCents: 900, currency: "USD",
    };
    const settleReq = (amountCents: number) => new Request("http://localhost/api/v1/settlements", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
        "idempotency-key": key("api-settle"),
      },
      body: JSON.stringify({ ...settleBody, amountCents }),
    });
    const [s1, s2] = await Promise.all([
      createSettlementRoute(settleReq(900)),
      createSettlementRoute(settleReq(900)),
    ]);
    expect([s1.status, s2.status].sort()).toEqual([200, 201]);
    const s1Body = await s1.json();
    const s2Body = await s2.json();
    expect(s1Body.settlement.id).toBe(s2Body.settlement.id);
    expect(await prisma.settlement.count({
      where: { recordedById: userA.id, amountInCents: 900 },
    })).toBe(1);
    const conflict = await createSettlementRoute(settleReq(950));
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe("idempotency_conflict");
  }, 30000);
});
