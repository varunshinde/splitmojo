import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "fs";

// Everyone an expense involves can edit all of it, and someone invited but
// not in yet can be put on one straight away:
//  - payer, people in the split and whoever added it may change every
//    field and add photos; nobody else may, and deleting is not widened
//  - each change is guarded by the version and says who made it
//  - the group sees an invited person's share at once; the person sees
//    nothing until they accept, then all of it, with the same balance
//  - declining, leaving instead of declining, and signing up later
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

vi.mock("../lib/mail", () => ({
  sendEmail: vi.fn(async () => ({ ok: true, dev: true })),
  getAppUrl: () => "http://localhost:3000",
  verificationEmailHtml: () => "", resetEmailHtml: () => "", existingAccountEmailHtml: () => "",
  deviceCodeEmailHtml: () => "", newSigninAlertEmailHtml: () => "", friendInviteEmailHtml: () => "",
  friendRequestEmailHtml: () => "", groupInviteEmailHtml: () => "",
}));
vi.mock("../lib/storage", () => ({
  storage: {
    save: vi.fn(async (name: string, data: Buffer) => ({ filePath: `mock://${Math.random()}-${name}`, fileSizeBytes: BigInt(data.byteLength) })),
    remove: vi.fn(async () => {}),
    read: vi.fn(async () => null),
  },
}));

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const run = process.env.DATABASE_URL ? describe : describe.skip;

/* eslint-disable @typescript-eslint/no-explicit-any */
run("involved editing and invited people (DB)", () => {
  let prisma: any, ledger: any, social: any, data: any, searchForUser: any, settle: any, authUtils: any, account: any, getActivityFeed: any;
  let amy: any, ben: any, cat: any, dan: any;
  let group: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const userIds: string[] = [];
  const groupIds: string[] = [];
  const url = new URL("http://localhost/x");

  const makeUser = async (name: string, extra = {}) => {
    const user = await prisma.user.create({
      data: { name, email: `inv-${name.toLowerCase()}-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date(), ...extra },
    });
    userIds.push(user.id);
    return user;
  };
  const pair = (a: string, b: string) => (a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a });
  const makeGroup = async (members: [any, string][], name = "Trip") => {
    const g = await prisma.group.create({
      data: {
        name: `${name} ${suffix}`,
        members: { create: members.map(([u, status]) => ({ userId: u.id, status, invitedById: amy.id })) },
      },
    });
    groupIds.push(g.id);
    return g;
  };
  const add = async (me: any, g: any, people: any[], extra = {}) =>
    (await (await ledger.createGroupExpense(me, g.id, {
      description: "Dinner", amountCents: 9000, currency: "USD", participants: people.map((u) => ({ userId: u.id })), ...extra,
    })).json()).expense;
  const read = async (me: any, id: string) => (await (await ledger.getExpense(me, id)).json()).expense;
  const edit = async (me: any, id: string, body: any) => (await (await ledger.patchExpense(me, id, body)).json()).expense;
  const upload = (me: any, id: string, role = "itemized") => {
    const fd = new FormData();
    fd.set("receipt", new File([new Uint8Array(PNG)], "r.png", { type: "image/png" }));
    fd.set("role", role);
    return ledger.uploadReceipt(me, id, new Request("http://localhost/u", { method: "POST", body: fd }));
  };
  const detail = async (me: any, g: any) => (await social.groupDetail(me, g.id, url)).json();
  const memberOf = (d: any, u: any) => d.members.find((m: any) => m.id === u.id);
  const fields = (e: any) => Object.fromEntries(e.participants.map((p: any) => [p.id, p.amountOwedCents]));
  const bearer = async (me: any) => {
    const token = authUtils.generateSessionToken();
    await prisma.session.create({ data: { userId: me.id, tokenHash: authUtils.hashToken(token), expiresAt: authUtils.sessionExpiry() } });
    return new Request("http://localhost/x", { headers: { authorization: `Bearer ${token}` } });
  };

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    ledger = await import("../lib/api-v1-ledger");
    social = await import("../lib/api-v1-social");
    data = await import("../lib/data");
    settle = await import("../lib/settle-ledger");
    account = await import("../lib/api-v1-account");
    getActivityFeed = (await import("../lib/activity-feed")).getActivityFeed;
    authUtils = await import("../lib/auth-utils");
    searchForUser = (await import("../lib/search-data")).searchForUser;
    [amy, ben, cat, dan] = [await makeUser("Amy"), await makeUser("Ben"), await makeUser("Cat"), await makeUser("Dan")];
    group = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"], [cat, "MEMBER"], [dan, "MEMBER"]]);
  }, 60000);

  afterAll(async () => {
    await prisma.group.deleteMany({ where: { id: { in: groupIds } } });
    await prisma.expense.deleteMany({ where: { paidById: { in: userIds } } });
    await prisma.activity.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.friendship.deleteMany({ where: { OR: [{ userAId: { in: userIds } }, { userBId: { in: userIds } }] } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60000);

  describe("editing", () => {
    it("someone in the split changes every field, and adds a photo later", async () => {
      const e = await add(amy, group, [amy, ben]);
      expect(e).toMatchObject({ canEdit: true, createdById: amy.id });
      const after = await edit(ben, e.id, {
        description: "Late dinner", amountCents: 12000, currency: "EUR", category: "Food", date: "2026-12-20", notes: "Tapas",
        paidById: ben.id, baseVersion: e.version,
        splitMode: "items",
        participants: [{ userId: amy.id }, { userId: ben.id }, { userId: cat.id }],
        items: [{ description: "Paella", amountCents: 10000, assignedToUserIds: [amy.id, cat.id] }],
        charges: [{ kind: "tip", amountCents: 2000 }],
      });
      expect(after).toMatchObject({
        description: "Late dinner", amountCents: 12000, currency: "EUR", category: "Food", notes: "Tapas",
        paidBy: { id: ben.id }, splitMode: "items", version: e.version + 1,
      });
      expect(after.date).toContain("2026-12-20");
      expect(fields(after)).toEqual({ [amy.id]: 6000, [ben.id]: 0, [cat.id]: 6000 });

      const photo = await (await upload(cat, e.id)).json();
      expect(photo.receipt.role).toBe("itemized");
      expect((await read(amy, e.id)).receipts).toHaveLength(1);
      expect(Number((await prisma.user.findUnique({ where: { id: cat.id } })).receiptStorageUsedBytes)).toBe(PNG.byteLength);
      // Deleting the expense gives the storage back to whoever used it.
      await ledger.deleteExpense(amy, e.id);
      expect(Number((await prisma.user.findUnique({ where: { id: cat.id } })).receiptStorageUsedBytes)).toBe(0);
    });

    it("whoever added it can edit it without paying or sharing, but not delete it", async () => {
      const e = await add(cat, group, [amy, ben], { paidById: amy.id });
      expect((await read(cat, e.id)).canEdit).toBe(true);
      expect((await edit(cat, e.id, { amountCents: 8000 })).amountCents).toBe(8000);
      await expect(ledger.deleteExpense(cat, e.id)).rejects.toMatchObject({ status: 404 });
      // It is not money of theirs, so it stays out of their own lists.
      expect((await data.getMyExpenses(cat.id)).some((x: any) => x.id === e.id)).toBe(false);
    });

    it("a member it does not involve can look, and change nothing", async () => {
      const e = await add(amy, group, [amy, ben]);
      expect(await read(dan, e.id)).toMatchObject({ canEdit: false });
      for (const attempt of [
        () => edit(dan, e.id, { description: "Mine" }),
        () => edit(dan, e.id, { amountCents: 1 }),
        () => ledger.recompose(dan, e.id, { amountCents: 1, splitMode: "equal", participants: [{ userId: dan.id }] }),
        () => ledger.addItem(dan, e.id, { description: "x", amountCents: 1 }),
        () => ledger.addTip(dan, e.id, { tipCents: 100 }),
        () => ledger.applyItemization(dan, e.id),
        () => ledger.deleteExpense(dan, e.id),
        () => upload(dan, e.id),
      ]) await expect(attempt()).rejects.toMatchObject({ status: 404 });
      expect(await read(amy, e.id)).toMatchObject({ description: "Dinner", amountCents: 9000, version: e.version });
    });

    it("someone who left the group can look, and change no money", async () => {
      const g = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"]]);
      const e = await add(amy, g, [amy, ben]);
      await social.leaveGroup(ben, g.id);
      expect(await read(ben, e.id)).toMatchObject({ canEdit: false });
      for (const attempt of [
        () => edit(ben, e.id, { amountCents: 1 }), () => ledger.addTip(ben, e.id, { tipCents: 100 }), () => upload(ben, e.id),
      ]) await expect(attempt()).rejects.toMatchObject({ status: 403, code: "not_a_group_member" });
    });

    it("two people editing at once: the second is told to reload, whichever way they edit", async () => {
      const e = await add(amy, group, [amy, ben]);
      await edit(ben, e.id, { amountCents: 10000, baseVersion: e.version });
      for (const body of [
        { amountCents: 11000, baseVersion: e.version },
        { notes: "Old copy", baseVersion: e.version },
        { splitMode: "equal", amountCents: 11000, baseVersion: e.version },
      ]) await expect(edit(amy, e.id, body)).rejects.toMatchObject({ status: 409, code: "expense_version_conflict" });
      expect(await read(amy, e.id)).toMatchObject({ amountCents: 10000, notes: null });
      const raced = await Promise.allSettled([amy, ben].map((u, i) => edit(u, e.id, { amountCents: 20000 + i, baseVersion: e.version + 1 })));
      expect(raced.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    });

    it("the history says who changed what, and repeating an edit adds nothing", async () => {
      const e = await add(amy, group, [amy, ben]);
      await edit(ben, e.id, { amountCents: 12000, notes: "With tip" });
      await edit(ben, e.id, { amountCents: 12000, notes: "With tip" });
      await ledger.addItem(amy, e.id, { description: "Soup", amountCents: 500 });
      await upload(ben, e.id);
      const { history } = await read(amy, e.id);
      expect(history.map((h: any) => h.text)).toEqual([
        "Ben added a receipt photo",
        'You added the item "Soup"',
        "Ben changed the amount (USD 90.00 to USD 120.00) and the notes",
        "You added this expense",
      ]);
      expect(history[2].actor).toEqual({ id: ben.id, name: "Ben" });
      const { items } = await getActivityFeed(amy, { groupId: group.id, take: 100 });
      expect(items.filter((a: any) => a.data.expenseId === e.id).map((a: any) => a.message)).toEqual([
        "Ben added a receipt photo to “Dinner”",
        "Ben edited “Dinner”: changed the amount (USD 90.00 to USD 120.00) and the notes",
        "You paid for “Dinner”",
      ]);
    });

    it("a new amount is not reported as a change to the tax, tip or fees", async () => {
      // The phone sends a composition even for a plain total.
      const plain = { splitMode: "equal", charges: [], items: [] };
      const e = await add(amy, group, [amy, ben], plain);
      await edit(ben, e.id, { amountCents: 12000, participants: [{ userId: amy.id }, { userId: ben.id }], ...plain });
      await edit(ben, e.id, {
        amountCents: 12000, participants: [{ userId: amy.id }, { userId: ben.id }], splitMode: "equal", items: [],
        charges: [{ kind: "tip", label: "Tip", amountCents: 2000, allocation: "equal" }],
      });
      const { history } = await read(amy, e.id);
      expect(history.slice(0, 2).map((h: any) => h.text)).toEqual([
        "Ben changed the tax, tip or fees",
        "Ben changed the amount (USD 90.00 to USD 120.00)",
      ]);
    });

    it("taking yourself off an expense saves, and then it is no longer yours to change", async () => {
      await prisma.friendship.create({ data: { ...pair(amy.id, ben.id), status: "ACCEPTED" } });
      const e = (await (await ledger.createFriendExpense(amy, {
        description: "Taxi", amountCents: 3000, currency: "USD", participants: [{ userId: amy.id }, { userId: ben.id }],
      })).json()).expense;
      const after = await edit(ben, e.id, { participants: [{ userId: amy.id }] });
      expect(after).toMatchObject({ canEdit: false });
      await expect(ledger.getExpense(ben, e.id)).rejects.toMatchObject({ status: 404 });
    });

    it("an edit cannot bring in a stranger or someone blocked", async () => {
      const e = await add(amy, group, [amy, ben]);
      const stranger = await makeUser("Stranger");
      await expect(edit(ben, e.id, { participants: [{ userId: amy.id }, { userId: stranger.id }] }))
        .rejects.toMatchObject({ code: "participant_out_of_scope" });
      await prisma.friendship.create({ data: { ...pair(ben.id, dan.id), status: "BLOCKED" } });
      await expect(edit(ben, e.id, { participants: [{ userId: amy.id }, { userId: ben.id }, { userId: dan.id }] }))
        .rejects.toMatchObject({ code: "expense_invalid" });
      // The block does not freeze what was there before it.
      expect((await edit(ben, e.id, { amountCents: 7000 })).amountCents).toBe(7000);
    });
  });

  describe("invited to a group", () => {
    let trip: any, eve: any, expense: any;
    const seenBy = async (u: any) => ({
      list: (await data.getMyExpenses(u.id)).filter((e: any) => !e.voidedAt).length,
      one: await data.getMyExpense(u.id, expense.id),
      search: (await searchForUser(u.id, "Dinner", "USD")).expenses.length,
      feed: (await getActivityFeed(u, { take: 50 })).items.filter((i: any) => i.type === "expense").length,
    });
    beforeAll(async () => {
      eve = await makeUser("Eve");
      trip = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"], [eve, "INVITED"]], "Invite trip");
      expense = await add(amy, trip, [amy, ben, eve]);
    });

    it("the group sees the share, marked invited, under the address they were invited by", async () => {
      expect(fields(expense)).toEqual({ [amy.id]: 3000, [ben.id]: 3000, [eve.id]: 3000 });
      expect(expense.participants.find((p: any) => p.id === eve.id)).toMatchObject({ invited: true, name: eve.email });
      const d = await detail(ben, trip);
      expect(d.invitedCanShare).toBe(true);
      expect(memberOf(d, eve)).toMatchObject({ status: "INVITED", netCents: -3000, name: eve.email });
      expect(memberOf(d, amy).netCents).toBe(6000);
      expect(d.formerMemberBalances).toEqual([]);
      expect(d.settlePlan.find((p: any) => p.fromUserId === eve.id)).toMatchObject({ toUserId: amy.id, amountCents: 3000, awaitingInvitation: true, fromName: eve.email });
      expect(JSON.stringify(d)).not.toContain('"Eve"');
    });

    it("the invited person sees the invitation and none of the money", async () => {
      expect(await seenBy(eve)).toEqual({ list: 0, one: null, search: 0, feed: 0 });
      await expect(ledger.getExpense(eve, expense.id)).rejects.toMatchObject({ status: 404 });
      await expect(edit(eve, expense.id, { amountCents: 1 })).rejects.toMatchObject({ status: 404 });
      await ledger.deleteExpense(amy, expense.id);
      await ledger.restoreExpense(amy, expense.id);
      for (const response of [await account.activityResponse(await bearer(eve)), await account.exportResponse(await bearer(eve)), await social.listFriends(eve)]) {
        expect(response.status).toBe(200);
        expect(await response.text()).not.toMatch(/Dinner|Invite trip|3000/);
      }
      expect(await settle.canSettleWith(eve.id, amy.id)).toBe(false);
      expect(await settle.canSettleWith(amy.id, eve.id)).toBe(false);
    });

    it("they can pay for something they share, but not for something they do not", async () => {
      const paid = await add(amy, trip, [amy, eve], { paidById: eve.id, amountCents: 1000 });
      expect(paid.paidBy).toMatchObject({ id: eve.id, invited: true });
      await ledger.deleteExpense(amy, paid.id);
      await expect(add(amy, trip, [amy], { paidById: eve.id })).rejects.toMatchObject({ code: "payer_pending_not_participant" });
      await expect(edit(ben, expense.id, { paidById: eve.id, participants: [{ userId: amy.id }, { userId: ben.id }] }))
        .rejects.toMatchObject({ code: "payer_pending_not_participant" });
    });

    it("accepting makes it theirs, with every balance unchanged", async () => {
      const before = await detail(amy, trip);
      await social.acceptGroupInvite(eve, trip.id);
      const after = await detail(amy, trip);
      for (const u of [amy, ben, eve]) expect(memberOf(after, u).netCents).toBe(memberOf(before, u).netCents);
      expect(memberOf(after, eve)).toMatchObject({ status: "MEMBER", name: "Eve" });
      expect(after.settlePlan.every((p: any) => !p.awaitingInvitation)).toBe(true);
      expect(await seenBy(eve)).toMatchObject({ list: 1, search: 1, feed: 1 });
      expect((await detail(eve, trip)).group.netCents).toBe(-3000);
      expect((await edit(eve, expense.id, { amountCents: 6000, baseVersion: (await read(eve, expense.id)).version })).amountCents).toBe(6000);
      expect(await settle.canSettleWith(eve.id, amy.id)).toBe(true);
    });
  });

  it.each([
    ["declining", (u: any, g: any) => social.declineGroupInvite(u, g.id)],
    ["leaving instead of declining", (u: any, g: any) => social.leaveGroup(u, g.id)],
  ])("%s: the group keeps the amount and can edit it away; the person never sees it", async (_, turnDown) => {
    const fay = await makeUser(`Fay${Math.random().toString(36).slice(2)}`);
    const g = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"], [fay, "INVITED"]]);
    const e = await add(amy, g, [amy, ben, fay]);
    await turnDown(fay, g);
    expect((await prisma.groupMember.findFirst({ where: { userId: fay.id } })).status).toBe("DECLINED");
    expect(await data.getMyExpenses(fay.id)).toEqual([]);
    const d = await detail(amy, g);
    expect(memberOf(d, fay)).toBeUndefined();
    expect(d.formerMemberBalances).toEqual([{ userId: fay.id, name: fay.email, netCents: -3000 }]);
    // Not on anything new, and off this one when somebody takes them off.
    await expect(add(amy, g, [amy, fay])).rejects.toMatchObject({ code: "participant_out_of_scope" });
    expect(fields(await edit(ben, e.id, { participants: [{ userId: amy.id }, { userId: ben.id }] }))).toEqual({ [amy.id]: 4500, [ben.id]: 4500 });
    expect((await detail(amy, g)).formerMemberBalances).toEqual([]);
  });

  it("someone invited back after leaving keeps the history they had", async () => {
    const g = await makeGroup([[amy, "MEMBER"], [cat, "MEMBER"]]);
    const e = await add(amy, g, [amy, cat]);
    await social.leaveGroup(cat, g.id);
    await prisma.groupMember.create({ data: { userId: cat.id, groupId: g.id, status: "INVITED", invitedById: amy.id } });
    expect(await data.getMyExpense(cat.id, e.id)).not.toBeNull();
  });

  it("no account yet: on expenses by email, and all of it is there after signing up", async () => {
    const email = `inv-nobody-${suffix}@example.com`;
    const g = await makeGroup([[amy, "MEMBER"]]);
    await social.addGroupMembers(amy, g.id, { email }, new Headers());
    const ghost = await prisma.user.findUnique({ where: { email } });
    userIds.push(ghost.id);
    expect(ghost.isPlaceholder).toBe(true);
    await add(amy, g, [amy, ghost]);
    expect(memberOf(await detail(amy, g), ghost)).toMatchObject({ isPlaceholder: true, netCents: -4500 });
    // Signing up claims the same row (decideSignup), then they accept.
    const { decideSignup } = await import("../lib/friends");
    expect(decideSignup({ id: ghost.id, email, isPlaceholder: true })).toMatchObject({ kind: "claim-placeholder", userId: ghost.id });
    const joined = await prisma.user.update({ where: { id: ghost.id }, data: { isPlaceholder: false, name: "Nobody", passwordHash: "x" } });
    expect(await data.getMyExpenses(joined.id)).toEqual([]);
    await social.acceptGroupInvite(joined, g.id);
    expect(await data.getMyExpenses(joined.id)).toHaveLength(1);
    expect((await detail(joined, g)).group.netCents).toBe(-4500);
  });

  it("a pending friend: split straight away, same balance after they accept or decline", async () => {
    const [gus, hal] = [await makeUser("Gus"), await makeUser("Hal")];
    for (const u of [gus, hal]) await prisma.friendship.create({ data: { ...pair(amy.id, u.id), status: "PENDING", requestedById: amy.id } });
    for (const u of [gus, hal]) {
      const e = await ledger.createFriendExpense(amy, {
        description: "Coffee", amountCents: 1000, currency: "USD", participants: [{ userId: amy.id }, { userId: u.id }],
      });
      expect(e.status).toBe(201);
    }
    const owes = async (u: any) => (await data.getMyExpenses(u.id)).flatMap((e: any) => e.splits).find((s: any) => s.userId === u.id)?.amountOwedInCents;
    expect([await owes(gus), await owes(hal)]).toEqual([500, 500]);
    await prisma.friendship.updateMany({ where: pair(amy.id, gus.id), data: { status: "ACCEPTED" } });
    await prisma.friendship.deleteMany({ where: pair(amy.id, hal.id) });
    expect([await owes(gus), await owes(hal)]).toEqual([500, 500]);
  });

  it("settling says what waits for an invitation apart from groups no longer shared", async () => {
    const [ivy, jon] = [await makeUser("Ivy"), await makeUser("Jon")];
    for (const u of [ivy, jon]) await prisma.friendship.create({ data: { ...pair(amy.id, u.id), status: "ACCEPTED" } });
    const g = await makeGroup([[amy, "MEMBER"], [ivy, "INVITED"], [jon, "MEMBER"]]);
    await add(amy, g, [amy, ivy, jon]);
    await social.leaveGroup(jon, g.id);
    const options = async (u: any) => (await ledger.settleOptions(amy, u.id)).json();
    expect(await options(ivy)).toMatchObject({ scopes: [], awaitingGroups: { netCents: 3000, currency: "USD" }, unsharedGroups: null });
    expect(await options(jon)).toMatchObject({ scopes: [], awaitingGroups: null, unsharedGroups: { netCents: 3000, currency: "USD" } });
    await expect(ledger.createSettlement(amy, { fromUserId: ivy.id, toUserId: amy.id, amountCents: 3000, groupId: g.id, currency: "USD" }))
      .rejects.toMatchObject({ status: 400 });
  });
});
