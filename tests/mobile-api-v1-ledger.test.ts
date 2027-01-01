import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Mobile API v1 ledger contract tests: expenses, items, settlements,
// receipts. DB-backed against the test database with mail and storage
// mocked, following the suite convention.
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^[\"']|[\"']$/g, "");
}

vi.mock("../lib/mail", () => ({
  sendEmail: vi.fn(async () => ({ ok: true, dev: true })),
  getAppUrl: () => "http://localhost:3000",
  verificationEmailHtml: (link: string) => link,
  resetEmailHtml: (link: string) => link,
  existingAccountEmailHtml: () => "existing-account notice",
  deviceCodeEmailHtml: (code: string) => code,
  newSigninAlertEmailHtml: () => "signin-alert",
  friendInviteEmailHtml: () => "invite",
  friendRequestEmailHtml: () => "request",
  groupInviteEmailHtml: () => "group-invite",
}));

// In-memory storage stand-in; `failNextSave` simulates a backend outage.
const store = new Map<string, Buffer>();
let failNextSave = false;
vi.mock("../lib/storage", () => ({
  storage: {
    save: vi.fn(async (fileName: string, data: Buffer) => {
      if (failNextSave) {
        failNextSave = false;
        throw new Error("storage unavailable");
      }
      const filePath = `mock://${Date.now()}-${fileName}`;
      store.set(filePath, data);
      return { filePath, fileSizeBytes: BigInt(data.byteLength) };
    }),
    remove: vi.fn(async (filePath: string) => {
      store.delete(filePath);
    }),
    read: vi.fn(async (filePath: string) => {
      const body = store.get(filePath);
      return body ? { body, contentType: "image/png" } : null;
    }),
  },
}));

import { expenseCreateSchema, settlementCreateSchema } from "../lib/api-v1-ledger";

describe("ledger schemas (pure)", () => {
  it("validates expense and settlement bodies", () => {
    expect(
      expenseCreateSchema.safeParse({
        description: "Dinner",
        amountCents: 1000,
        participants: [{ userId: "a" }],
      }).success,
    ).toBe(true);
    expect(
      expenseCreateSchema.safeParse({ description: "Dinner", amountCents: 10.5, participants: [{ userId: "a" }] })
        .success,
    ).toBe(false);
    expect(expenseCreateSchema.safeParse({ description: "Dinner", amountCents: 1000, participants: [] }).success).toBe(
      false,
    );
    expect(
      settlementCreateSchema.safeParse({ fromUserId: "a", toUserId: "b", amountCents: 500 }).success,
    ).toBe(true);
    expect(settlementCreateSchema.safeParse({ fromUserId: "a", toUserId: "b", amountCents: -1 }).success).toBe(false);
  });
});

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("mobile api v1 ledger flow (DB, mail + storage mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, authUtils: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let createExpense: any, getExpenseRoute: any, patchExpenseRoute: any, deleteRoute: any, restoreRoute: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let addItemRoute: any, deleteItemRoute: any, applyRoute: any, groupExpenseRoute: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let createSettlementRoute: any, getSettlementRoute: any, confirmRoute: any, rejectRoute: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let voidRoute: any, confirmVoidRoute: any, rejectVoidRoute: any, uploadRoute: any, downloadRoute: any;

  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const ids: string[] = [];
  let meId = "", friendId = "", pendingId = "", strangerId = "", groupId = "";
  let meToken = "", friendToken = "", strangerToken = "";

  const req = (path: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
    new Request(`http://localhost${path}`, {
      method: init.method ?? "GET",
      headers: {
        "content-type": "application/json",
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const sumShares = (expense: { participants: { amountOwedCents: number }[] }) =>
    expense.participants.reduce((a, p) => a + p.amountOwedCents, 0);

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    authUtils = await import("../lib/auth-utils");
    createExpense = (await import("../app/api/v1/expenses/route")).POST;
    const detail = await import("../app/api/v1/expenses/[id]/route");
    getExpenseRoute = detail.GET;
    patchExpenseRoute = detail.PATCH;
    deleteRoute = (await import("../app/api/v1/expenses/[id]/delete/route")).POST;
    restoreRoute = (await import("../app/api/v1/expenses/[id]/restore/route")).POST;
    addItemRoute = (await import("../app/api/v1/expenses/[id]/items/route")).POST;
    deleteItemRoute = (await import("../app/api/v1/expenses/[id]/items/[itemId]/route")).DELETE;
    applyRoute = (await import("../app/api/v1/expenses/[id]/apply-itemization/route")).POST;
    groupExpenseRoute = (await import("../app/api/v1/groups/[id]/expenses/route")).POST;
    createSettlementRoute = (await import("../app/api/v1/settlements/route")).POST;
    getSettlementRoute = (await import("../app/api/v1/settlements/[id]/route")).GET;
    confirmRoute = (await import("../app/api/v1/settlements/[id]/confirm/route")).POST;
    rejectRoute = (await import("../app/api/v1/settlements/[id]/reject/route")).POST;
    voidRoute = (await import("../app/api/v1/settlements/[id]/void/route")).POST;
    confirmVoidRoute = (await import("../app/api/v1/settlements/[id]/confirm-void/route")).POST;
    rejectVoidRoute = (await import("../app/api/v1/settlements/[id]/reject-void/route")).POST;
    uploadRoute = (await import("../app/api/v1/expenses/[id]/receipt/route")).POST;
    downloadRoute = (await import("../app/api/v1/receipts/[id]/route")).GET;

    const hash = await authUtils.hashPassword("ledger-pass-123");
    const mk = async (name: string, tag: string) => {
      const u = await prisma.user.create({
        data: { name, email: `ledger-${tag}-${suffix}@example.com`, passwordHash: hash, emailVerifiedAt: new Date() },
      });
      ids.push(u.id);
      return u.id;
    };
    meId = await mk("Ledger Me", "me");
    friendId = await mk("Ledger Friend", "fr");
    pendingId = await mk("Ledger Pending", "pe");
    strangerId = await mk("Ledger Stranger", "st");
    const pair = (a: string, b: string) => (a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a });
    await prisma.friendship.create({ data: { ...pair(meId, friendId), status: "ACCEPTED", requestedById: meId } });
    await prisma.friendship.create({ data: { ...pair(meId, pendingId), status: "PENDING", requestedById: pendingId } });
    const group = await prisma.group.create({ data: { name: `Ledger Group ${suffix}`, baseCurrency: "USD" } });
    groupId = group.id;
    await prisma.groupMember.createMany({
      data: [
        { userId: meId, groupId, status: "MEMBER" },
        { userId: friendId, groupId, status: "MEMBER" },
        { userId: pendingId, groupId, status: "INVITED", invitedById: meId },
      ],
    });
    const mint = async (userId: string) => {
      const token = authUtils.generateSessionToken();
      await prisma.session.create({
        data: { tokenHash: authUtils.hashToken(token), userId, expiresAt: authUtils.sessionExpiry() },
      });
      return token;
    };
    meToken = await mint(meId);
    friendToken = await mint(friendId);
    strangerToken = await mint(strangerId);
  }, 60000);

  afterAll(async () => {
    for (const id of ids) await prisma.user.delete({ where: { id } }).catch(() => {});
    await prisma.group.deleteMany({ where: { id: groupId } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("split modes sum exactly to the total, rounding included", async () => {
    // Equal with remainder: 100.00 across 3 -> 3334/3333/3333.
    const equal = await createExpense(
      req("/api/v1/expenses", {
        method: "POST",
        token: meToken,
        body: {
          description: "Equal",
          amountCents: 10000,
          participants: [{ userId: meId }, { userId: friendId }, { userId: pendingId }],
        },
      }),
    );
    expect(equal.status).toBe(201);
    const equalBody = await equal.json();
    expect(sumShares(equalBody.expense)).toBe(10000);
    expect(equalBody.expense.participants.map((p: { amountOwedCents: number }) => p.amountOwedCents)).toEqual([
      3334, 3333, 3333,
    ]);

    const exact = await createExpense(
      req("/api/v1/expenses", {
        method: "POST",
        token: meToken,
        body: {
          description: "Exact",
          amountCents: 10000,
          mode: "exact",
          participants: [
            { userId: meId, value: 7000 },
            { userId: friendId, value: 3000 },
          ],
        },
      }),
    );
    expect(exact.status).toBe(201);
    expect(sumShares((await exact.json()).expense)).toBe(10000);

    const badExact = await createExpense(
      req("/api/v1/expenses", {
        method: "POST",
        token: meToken,
        body: {
          description: "Exact mismatch",
          amountCents: 10000,
          mode: "exact",
          participants: [
            { userId: meId, value: 7000 },
            { userId: friendId, value: 2000 },
          ],
        },
      }),
    );
    expect(badExact.status).toBe(400);
    expect((await badExact.json()).error.code).toBe("expense_invalid");

    const pct = await createExpense(
      req("/api/v1/expenses", {
        method: "POST",
        token: meToken,
        body: {
          description: "Percent",
          amountCents: 9999,
          mode: "percentage",
          participants: [
            { userId: meId, value: 33 },
            { userId: friendId, value: 67 },
          ],
        },
      }),
    );
    expect(pct.status).toBe(201);
    expect(sumShares((await pct.json()).expense)).toBe(9999);

    const shares = await createExpense(
      req("/api/v1/expenses", {
        method: "POST",
        token: meToken,
        body: {
          description: "Shares",
          amountCents: 10000,
          mode: "shares",
          participants: [
            { userId: meId, value: 2 },
            { userId: friendId, value: 1 },
          ],
        },
      }),
    );
    expect(shares.status).toBe(201);
    const sharesBody = await shares.json();
    expect(sumShares(sharesBody.expense)).toBe(10000);
    expect(sharesBody.expense.participants[0].amountOwedCents).toBe(6667);
  }, 60000);

  it("participant rules: pending friend allowed, stranger readably rejected", async () => {
    const stranger = await createExpense(
      req("/api/v1/expenses", {
        method: "POST",
        token: meToken,
        body: {
          description: "Stranger split",
          amountCents: 1000,
          participants: [{ userId: meId }, { userId: strangerId }],
        },
      }),
    );
    expect(stranger.status).toBe(400);
    const body = await stranger.json();
    expect(body.error.code).toBe("participant_out_of_scope");
    expect(body.error.message).toMatch(/friend/);

    const noAuth = await createExpense(
      req("/api/v1/expenses", {
        method: "POST",
        body: { description: "No auth", amountCents: 1000, participants: [{ userId: meId }] },
      }),
    );
    expect(noAuth.status).toBe(401);
  }, 60000);

  it("group expense: members only, invited member cannot be charged", async () => {
    const ok = await groupExpenseRoute(
      req(`/api/v1/groups/${groupId}/expenses`, {
        method: "POST",
        token: meToken,
        body: {
          description: "Group dinner",
          amountCents: 6000,
          participants: [{ userId: meId }, { userId: friendId }],
        },
      }),
      ctx(groupId),
    );
    expect(ok.status).toBe(201);
    expect((await ok.json()).expense.groupId).toBe(groupId);

    const invited = await groupExpenseRoute(
      req(`/api/v1/groups/${groupId}/expenses`, {
        method: "POST",
        token: meToken,
        body: {
          description: "Charge invitee",
          amountCents: 6000,
          participants: [{ userId: meId }, { userId: pendingId }],
        },
      }),
      ctx(groupId),
    );
    expect(invited.status).toBe(400);
    expect((await invited.json()).error.code).toBe("participant_out_of_scope");

    const outsider = await groupExpenseRoute(
      req(`/api/v1/groups/${groupId}/expenses`, {
        method: "POST",
        token: strangerToken,
        body: { description: "Outsider", amountCents: 1000, participants: [{ userId: strangerId }] },
      }),
      ctx(groupId),
    );
    expect(outsider.status).toBe(404);
  }, 60000);

  it("detail, edit, void, restore permissions", async () => {
    const created = await createExpense(
      req("/api/v1/expenses", {
        method: "POST",
        token: meToken,
        body: {
          description: "Editable",
          amountCents: 5000,
          participants: [{ userId: meId }, { userId: friendId }],
        },
      }),
    );
    const expenseId = (await created.json()).expense.id;

    const strangerView = await getExpenseRoute(req(`/api/v1/expenses/${expenseId}`, { token: strangerToken }), ctx(expenseId));
    expect(strangerView.status).toBe(404);

    // Participant (not payer) cannot change money, like web, but can
    // still fix metadata. The payer can change the amount.
    const participantMoneyEdit = await patchExpenseRoute(
      req(`/api/v1/expenses/${expenseId}`, {
        method: "PATCH",
        token: friendToken,
        body: { description: "Edited by participant", amountCents: 6000 },
      }),
      ctx(expenseId),
    );
    expect(participantMoneyEdit.status).toBe(403);
    expect((await participantMoneyEdit.json()).error.code).toBe("payer_only");

    const participantMetadataEdit = await patchExpenseRoute(
      req(`/api/v1/expenses/${expenseId}`, {
        method: "PATCH",
        token: friendToken,
        body: { description: "Edited by participant" },
      }),
      ctx(expenseId),
    );
    expect(participantMetadataEdit.status).toBe(200);

    const edited = await patchExpenseRoute(
      req(`/api/v1/expenses/${expenseId}`, {
        method: "PATCH",
        token: meToken,
        body: { amountCents: 6000 },
      }),
      ctx(expenseId),
    );
    expect(edited.status).toBe(200);
    const editedBody = await edited.json();
    expect(editedBody.expense.description).toBe("Edited by participant");
    expect(sumShares(editedBody.expense)).toBe(6000);

    const strangerEdit = await patchExpenseRoute(
      req(`/api/v1/expenses/${expenseId}`, { method: "PATCH", token: strangerToken, body: { description: "Nope" } }),
      ctx(expenseId),
    );
    expect(strangerEdit.status).toBe(404);

    // Participant deletes; deleter can restore (#352, web parity).
    const voided = await deleteRoute(
      req(`/api/v1/expenses/${expenseId}/delete`, { method: "POST", token: friendToken }),
      ctx(expenseId),
    );
    expect(voided.status).toBe(200);
    const voidedBody = await voided.json();
    expect(voidedBody.expense.state).toBe("voided"); // legacy state kept
    expect(voidedBody.expense.deleted).toBe(true);

    const editVoided = await patchExpenseRoute(
      req(`/api/v1/expenses/${expenseId}`, { method: "PATCH", token: meToken, body: { description: "Nope" } }),
      ctx(expenseId),
    );
    expect(editVoided.status).toBe(409);

    const friendRestore = await restoreRoute(
      req(`/api/v1/expenses/${expenseId}/restore`, { method: "POST", token: friendToken }),
      ctx(expenseId),
    );
    expect(friendRestore.status).toBe(200);
    expect((await friendRestore.json()).expense.deleted).toBe(false);

    // Payer deletes; a participant who is neither payer nor deleter
    // cannot restore, the payer can.
    await deleteRoute(req(`/api/v1/expenses/${expenseId}/delete`, { method: "POST", token: meToken }), ctx(expenseId));
    const blockedRestore = await restoreRoute(
      req(`/api/v1/expenses/${expenseId}/restore`, { method: "POST", token: friendToken }),
      ctx(expenseId),
    );
    expect(blockedRestore.status).toBe(403);
    const restored = await restoreRoute(
      req(`/api/v1/expenses/${expenseId}/restore`, { method: "POST", token: meToken }),
      ctx(expenseId),
    );
    expect(restored.status).toBe(200);
    expect((await restored.json()).expense.state).toBe("active");
  }, 60000);

  it("items and apply-itemization drive the splits", async () => {
    const created = await createExpense(
      req("/api/v1/expenses", {
        method: "POST",
        token: meToken,
        body: {
          description: "Itemized",
          amountCents: 10000,
          participants: [{ userId: meId }, { userId: friendId }],
        },
      }),
    );
    const expenseId = (await created.json()).expense.id;

    const item1 = await addItemRoute(
      req(`/api/v1/expenses/${expenseId}/items`, {
        method: "POST",
        token: meToken,
        body: { description: "My dish", amountCents: 4000, assignedToUserIds: [meId, strangerId] },
      }),
      ctx(expenseId),
    );
    expect(item1.status).toBe(201);
    const item1Body = await item1.json();
    // Outsider assignment dropped, never charged.
    expect(item1Body.item.assignedToUserIds).toEqual([meId]);

    // Participants cannot change receipt items; the payer can.
    const participantItem = await addItemRoute(
      req(`/api/v1/expenses/${expenseId}/items`, {
        method: "POST",
        token: friendToken,
        body: { description: "Shared", amountCents: 2000, assignedToUserIds: [] },
      }),
      ctx(expenseId),
    );
    expect(participantItem.status).toBe(403);
    expect((await participantItem.json()).error.code).toBe("payer_only");

    const item2 = await addItemRoute(
      req(`/api/v1/expenses/${expenseId}/items`, {
        method: "POST",
        token: meToken,
        body: { description: "Shared", amountCents: 2000, assignedToUserIds: [] },
      }),
      ctx(expenseId),
    );
    expect(item2.status).toBe(201);
    const item2Id = (await item2.json()).item.id;

    // Money edit refused while items exist; metadata edit fine.
    const moneyEdit = await patchExpenseRoute(
      req(`/api/v1/expenses/${expenseId}`, { method: "PATCH", token: meToken, body: { amountCents: 11000 } }),
      ctx(expenseId),
    );
    expect(moneyEdit.status).toBe(409);
    expect((await moneyEdit.json()).error.code).toBe("expense_itemized");
    const metaEdit = await patchExpenseRoute(
      req(`/api/v1/expenses/${expenseId}`, { method: "PATCH", token: meToken, body: { category: "Food" } }),
      ctx(expenseId),
    );
    expect(metaEdit.status).toBe(200);

    // Non-payer cannot apply.
    const friendApply = await applyRoute(
      req(`/api/v1/expenses/${expenseId}/apply-itemization`, { method: "POST", token: friendToken }),
      ctx(expenseId),
    );
    expect(friendApply.status).toBe(403);

    const applied = await applyRoute(
      req(`/api/v1/expenses/${expenseId}/apply-itemization`, { method: "POST", token: meToken }),
      ctx(expenseId),
    );
    expect(applied.status).toBe(200);
    const appliedBody = await applied.json();
    // Me: 4000 + 1000 (shared) + 2000 (rest 4000 split evenly) = 7000.
    // Friend: 1000 + 2000 = 3000.
    expect(sumShares(appliedBody.expense)).toBe(10000);
    const byId = Object.fromEntries(
      appliedBody.expense.participants.map((p: { id: string; amountOwedCents: number }) => [p.id, p.amountOwedCents]),
    );
    expect(byId[meId]).toBe(7000);
    expect(byId[friendId]).toBe(3000);

    const removed = await deleteItemRoute(
      req(`/api/v1/expenses/${expenseId}/items/${item2Id}`, { method: "DELETE", token: meToken }),
      { params: Promise.resolve({ id: expenseId, itemId: item2Id }) },
    );
    expect(removed.status).toBe(200);
    expect((await removed.json()).deleted).toBe(true);
  }, 60000);

  it("creates an expense with its receipt items in one write", async () => {
    const post = (body: object) => createExpense(req("/api/v1/expenses", { method: "POST", token: meToken, body }));
    const base = { description: "Harbor Kitchen", amountCents: 6750, participants: [{ userId: meId }, { userId: friendId }] };
    const items = [
      { description: "Salmon", amountCents: 2400, assignedToUserIds: [meId] },
      { description: "Pasta", amountCents: 1850, assignedToUserIds: [friendId, friendId, strangerId] },
      { description: "Salad", amountCents: 2000 },
    ];

    // Items drive the shares; the 500 left over (tax) splits evenly.
    const created = await post({ ...base, items, splitByItems: true });
    expect(created.status).toBe(201);
    const { expense } = await created.json();
    const owed = Object.fromEntries(expense.participants.map((p: { id: string; amountOwedCents: number }) => [p.id, p.amountOwedCents]));
    expect(owed).toEqual({ [meId]: 2400 + 1000 + 250, [friendId]: 1850 + 1000 + 250 });
    expect(expense.items.map((i: { description: string; assignedToUserIds: string[] }) => [i.description, i.assignedToUserIds])).toEqual([
      ["Salmon", [meId]],
      ["Pasta", [friendId]],
      ["Salad", []],
    ]);

    // Someone else paying does not stop the items deciding the shares.
    const theirs = await (await post({ ...base, paidById: friendId, items, splitByItems: true })).json();
    expect(sumShares(theirs.expense)).toBe(6750);
    expect(theirs.expense.participants.find((p: { id: string }) => p.id === meId).amountOwedCents).toBe(3650);

    // Without splitByItems the lines are kept as notes beside the mode.
    const noted = await (await post({ ...base, items, mode: "equal" })).json();
    expect(noted.expense.participants.map((p: { amountOwedCents: number }) => p.amountOwedCents)).toEqual([3375, 3375]);
    expect(noted.expense.items).toHaveLength(3);
  }, 60000);

  it("refuses items that cannot make a split, and saves nothing", async () => {
    const before = await prisma.expense.count({ where: { paidById: meId } });
    const post = async (extra: object) => {
      const res = await createExpense(
        req("/api/v1/expenses", {
          method: "POST",
          token: meToken,
          body: { description: "Refused", amountCents: 1000, participants: [{ userId: meId }, { userId: friendId }], splitByItems: true, ...extra },
        }),
      );
      return [res.status, (await res.json()).error?.code];
    };
    expect(await post({ items: [{ description: "Too much", amountCents: 1001 }] })).toEqual([400, "items_exceed_total"]);
    expect(await post({ items: [] })).toEqual([400, "no_items"]);
    expect(await post({ items: [{ description: "Half", amountCents: 10.5 }] })).toEqual([400, "invalid_request"]);
    expect(await post({ items: Array.from({ length: 61 }, () => ({ description: "x", amountCents: 1 })) })).toEqual([400, "invalid_request"]);
    expect(await prisma.expense.count({ where: { paidById: meId } })).toBe(before);
  });

  it("an expense of your own needs nobody else and owes nobody", async () => {
    const res = await createExpense(
      req("/api/v1/expenses", { method: "POST", token: meToken, body: { description: "My lunch", amountCents: 1299, participants: [{ userId: meId }] } }),
    );
    expect(res.status).toBe(201);
    const { expense } = await res.json();
    expect(expense.participants).toMatchObject([{ id: meId, amountOwedCents: 1299 }]);
    expect(expense.paidBy.id).toBe(meId);
  });

  it("settlement lifecycle: confirm, reject, void dance, wrong party/state", async () => {
    const created = await createSettlementRoute(
      req("/api/v1/settlements", {
        method: "POST",
        token: meToken,
        body: { fromUserId: friendId, toUserId: meId, amountCents: 2500 },
      }),
    );
    expect(created.status).toBe(201);
    const s1 = (await created.json()).settlement;
    expect(s1.status).toBe("PENDING");
    expect(s1.countsTowardBalances).toBe(false);

    const strangerView = await getSettlementRoute(
      req(`/api/v1/settlements/${s1.id}`, { token: strangerToken }),
      ctx(s1.id),
    );
    expect(strangerView.status).toBe(404);

    // Recorder cannot confirm own entry.
    const ownConfirm = await confirmRoute(
      req(`/api/v1/settlements/${s1.id}/confirm`, { method: "POST", token: meToken }),
      ctx(s1.id),
    );
    expect(ownConfirm.status).toBe(409);

    const confirmed = await confirmRoute(
      req(`/api/v1/settlements/${s1.id}/confirm`, { method: "POST", token: friendToken }),
      ctx(s1.id),
    );
    expect(confirmed.status).toBe(200);
    expect((await confirmed.json()).settlement.status).toBe("CONFIRMED");

    // Wrong state: confirm again.
    const reconfirm = await confirmRoute(
      req(`/api/v1/settlements/${s1.id}/confirm`, { method: "POST", token: friendToken }),
      ctx(s1.id),
    );
    expect(reconfirm.status).toBe(409);

    // Void dance: request -> still counts -> own agree refused ->
    // other declines -> confirmed again -> request -> other agrees.
    const voidReq = await voidRoute(req(`/api/v1/settlements/${s1.id}/void`, { method: "POST", token: meToken }), ctx(s1.id));
    const voidReqBody = await voidReq.json();
    expect(voidReqBody.settlement.status).toBe("VOID_REQUESTED");
    expect(voidReqBody.settlement.countsTowardBalances).toBe(true);

    const ownAgree = await confirmVoidRoute(
      req(`/api/v1/settlements/${s1.id}/confirm-void`, { method: "POST", token: meToken }),
      ctx(s1.id),
    );
    expect(ownAgree.status).toBe(409);

    const declined = await rejectVoidRoute(
      req(`/api/v1/settlements/${s1.id}/reject-void`, { method: "POST", token: friendToken }),
      ctx(s1.id),
    );
    expect((await declined.json()).settlement.status).toBe("CONFIRMED");

    await voidRoute(req(`/api/v1/settlements/${s1.id}/void`, { method: "POST", token: friendToken }), ctx(s1.id));
    const agreed = await confirmVoidRoute(
      req(`/api/v1/settlements/${s1.id}/confirm-void`, { method: "POST", token: meToken }),
      ctx(s1.id),
    );
    expect((await agreed.json()).settlement.status).toBe("VOIDED");

    // Reject path + recorder cancel path.
    const c2 = await createSettlementRoute(
      req("/api/v1/settlements", {
        method: "POST",
        token: meToken,
        body: { fromUserId: meId, toUserId: friendId, amountCents: 1000 },
      }),
    );
    const s2 = (await c2.json()).settlement;
    const rejected = await rejectRoute(
      req(`/api/v1/settlements/${s2.id}/reject`, { method: "POST", token: friendToken }),
      ctx(s2.id),
    );
    expect((await rejected.json()).settlement.status).toBe("VOIDED");

    const c3 = await createSettlementRoute(
      req("/api/v1/settlements", {
        method: "POST",
        token: meToken,
        body: { fromUserId: meId, toUserId: friendId, amountCents: 1000, groupId },
      }),
    );
    expect(c3.status).toBe(201);
    const s3 = (await c3.json()).settlement;
    expect(s3.groupId).toBe(groupId);
    const cancelled = await voidRoute(
      req(`/api/v1/settlements/${s3.id}/void`, { method: "POST", token: meToken }),
      ctx(s3.id),
    );
    expect((await cancelled.json()).settlement.status).toBe("VOIDED");

    // Stranger settlement refused readably.
    const strangerSettle = await createSettlementRoute(
      req("/api/v1/settlements", {
        method: "POST",
        token: meToken,
        body: { fromUserId: meId, toUserId: strangerId, amountCents: 1000 },
      }),
    );
    expect(strangerSettle.status).toBe(400);
  }, 60000);

  it("receipt upload: payer-only, quota, invalid file, storage failure, download", async () => {
    const created = await createExpense(
      req("/api/v1/expenses", {
        method: "POST",
        token: meToken,
        body: {
          description: "Receipt expense",
          amountCents: 4200,
          participants: [{ userId: meId }, { userId: friendId }],
        },
      }),
    );
    const expenseId = (await created.json()).expense.id;
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64, 1),
    ]);
    const uploadReq = (token: string, file: File) => {
      const form = new FormData();
      form.set("receipt", file);
      return new Request(`http://localhost/api/v1/expenses/${expenseId}/receipt`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: form,
      });
    };

    // Non-payer participant refused.
    const friendUpload = await uploadRoute(
      uploadReq(friendToken, new File([png], "receipt.png", { type: "image/png" })),
      ctx(expenseId),
    );
    expect(friendUpload.status).toBe(403);
    expect((await friendUpload.json()).error.code).toBe("payer_only");

    // Fake image refused by magic bytes.
    const fake = await uploadRoute(
      uploadReq(meToken, new File([Buffer.from("<html>nope</html>")], "receipt.png", { type: "image/png" })),
      ctx(expenseId),
    );
    expect(fake.status).toBe(400);
    expect((await fake.json()).error.code).toBe("receipt_invalid");

    // Storage outage: readable failure, expense untouched.
    failNextSave = true;
    const outage = await uploadRoute(
      uploadReq(meToken, new File([png], "receipt.png", { type: "image/png" })),
      ctx(expenseId),
    );
    expect(outage.status).toBe(502);
    const afterOutage = await getExpenseRoute(req(`/api/v1/expenses/${expenseId}`, { token: meToken }), ctx(expenseId));
    expect((await afterOutage.json()).expense.receipt).toBeNull();

    // Quota: shrink it below the file size, then restore.
    const meRow = await prisma.user.findUnique({ where: { id: meId } });
    await prisma.user.update({
      where: { id: meId },
      data: { receiptStorageQuotaBytes: meRow.receiptStorageUsedBytes + BigInt(10) },
    });
    const overQuota = await uploadRoute(
      uploadReq(meToken, new File([png], "receipt.png", { type: "image/png" })),
      ctx(expenseId),
    );
    expect(overQuota.status).toBe(413);
    expect((await overQuota.json()).error.code).toBe("receipt_quota_exceeded");
    await prisma.user.update({
      where: { id: meId },
      data: { receiptStorageQuotaBytes: meRow.receiptStorageQuotaBytes },
    });

    // Success + authenticated download; stranger gets 404; no raw
    // storage location anywhere in the payload.
    const ok = await uploadRoute(
      uploadReq(meToken, new File([png], "receipt.png", { type: "image/png" })),
      ctx(expenseId),
    );
    expect(ok.status).toBe(201);
    const okBody = await ok.json();
    expect(okBody.receipt.id).toBeTruthy();
    expect(JSON.stringify(okBody)).not.toContain("mock://");

    const download = await downloadRoute(
      req(`/api/v1/receipts/${okBody.receipt.id}`, { token: friendToken }),
      ctx(okBody.receipt.id),
    );
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await download.arrayBuffer()).equals(png)).toBe(true);

    const strangerDownload = await downloadRoute(
      req(`/api/v1/receipts/${okBody.receipt.id}`, { token: strangerToken }),
      ctx(okBody.receipt.id),
    );
    expect(strangerDownload.status).toBe(404);
  }, 60000);
});
