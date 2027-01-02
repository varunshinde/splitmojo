import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "fs";

// Moving an expense that is outside groups, and the one activity feed:
//  - into a group: everything comes along, each balance moves once, and
//    the people and the group have to fit
//  - from one friend to another: exactly that person's part changes hands
//  - anyone involved edits every part, in a group or among friends
//  - a group's feed is the person's own feed for that group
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
run("moving expenses, and one activity feed (DB)", () => {
  let prisma: any, balances: any, moves: any, ledger: any, social: any, data: any, authUtils: any, account: any, getActivityFeed: any;
  let amy: any, ben: any, cat: any, dan: any, eve: any;
  let group: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const userIds: string[] = [];
  const groupIds: string[] = [];
  const url = new URL("http://localhost/x");

  const makeUser = async (name: string, extra = {}) => {
    const user = await prisma.user.create({
      data: { name, email: `mov-${name.toLowerCase()}-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date(), ...extra },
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
  const befriend = (a: any, b: any, status = "ACCEPTED") =>
    prisma.friendship.create({ data: { ...pair(a.id, b.id), status, requestedById: a.id } });
  const outside = async (me: any, people: any[], extra = {}) =>
    (await (await ledger.createFriendExpense(me, {
      description: "Taxi", amountCents: 9000, currency: "USD", participants: people.map((u) => ({ userId: u.id })), ...extra,
    })).json()).expense;
  const move = async (me: any, id: string, body: any) => (await (await ledger.moveExpense(me, id, body)).json()).expense;
  const options = async (me: any, id: string) => (await ledger.getMoveOptions(me, id)).json();
  const messages = async (me: any, g?: any) =>
    (await getActivityFeed(me, { groupId: g?.id, take: 200 })).items.map((i: any) => i.message);
  /** What everyone this touches owes, outside groups and over all. */
  const nets = async (me: any) => {
    const [expenses, settlements] = [await data.getMyExpenses(me.id), await data.getMySettlements(me.id)];
    const out = (rows: any[]) => rows.filter((r) => r.groupId === null);
    return { all: balances.myNet(me.id, expenses, settlements), outside: balances.myNet(me.id, out(expenses), out(settlements)) };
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
  const bearer = async (me: any, query = "") => {
    const token = authUtils.generateSessionToken();
    await prisma.session.create({ data: { userId: me.id, tokenHash: authUtils.hashToken(token), expiresAt: authUtils.sessionExpiry() } });
    return new Request(`http://localhost/x${query}`, { headers: { authorization: `Bearer ${token}` } });
  };

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    ledger = await import("../lib/api-v1-ledger");
    social = await import("../lib/api-v1-social");
    data = await import("../lib/data");
    balances = await import("../lib/balances");
    moves = await import("../lib/expense-move");
    account = await import("../lib/api-v1-account");
    getActivityFeed = (await import("../lib/activity-feed")).getActivityFeed;
    authUtils = await import("../lib/auth-utils");
    [amy, ben, cat, dan] = [await makeUser("Amy"), await makeUser("Ben"), await makeUser("Cat"), await makeUser("Dan")];
    eve = await makeUser("Eve");
    group = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"], [cat, "MEMBER"], [dan, "MEMBER"]]);
    for (const [a, b] of [[amy, ben], [amy, cat], [amy, dan], [ben, cat], [ben, eve]]) await befriend(a, b);
  }, 60000);

  afterAll(async () => {
    await prisma.group.deleteMany({ where: { id: { in: groupIds } } });
    await prisma.expense.deleteMany({ where: { paidById: { in: userIds } } });
    await prisma.activity.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.friendship.deleteMany({ where: { OR: [{ userAId: { in: userIds } }, { userBId: { in: userIds } }] } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60000);

  describe("moving into a group", () => {
    it("takes everything along, and moves each balance exactly once", async () => {
      const g = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"], [cat, "MEMBER"]], "Move");
      const e = await outside(amy, [amy, ben, cat], {
        splitMode: "items",
        items: [
          { description: "Van", amountCents: 6000, assignedToUserIds: [amy.id, ben.id] },
          { description: "Snack", amountCents: 1500, assignedToUserIds: [cat.id] },
        ],
        charges: [{ kind: "tip", label: "Tip", amountCents: 1500, allocation: "equal" }],
        notes: "Airport",
      });
      await upload(ben, e.id);
      await ledger.createSettlement(ben, { fromUserId: ben.id, toUserId: amy.id, amountCents: 1000, currency: "USD" });
      const before = { expense: await read(amy, e.id), nets: [await nets(amy), await nets(ben), await nets(cat)] };

      // Cat neither paid nor added it.
      const after = await move(cat, e.id, { groupId: g.id, baseVersion: before.expense.version });
      expect(before.expense.canMove).toBe(true);
      expect(after).toMatchObject({ groupId: g.id, canEdit: true, canMove: false, version: before.expense.version + 1 });
      for (const key of ["amountCents", "currency", "notes", "date", "splitMode", "splitValues", "participants", "items", "charges", "receipts", "createdById"]) {
        expect({ [key]: after[key] }).toEqual({ [key]: before.expense[key] });
      }
      const now = [await nets(amy), await nets(ben), await nets(cat)];
      expect(now.map((n) => n.all)).toEqual(before.nets.map((n) => n.all));
      const d = await detail(amy, g);
      for (const [i, u] of [amy, ben, cat].entries()) {
        expect(memberOf(d, u).netCents).toBe(before.nets[i].outside - now[i].outside);
      }
      expect(memberOf(d, ben).netCents).toBe(-fields(after)[ben.id]);

      const { history } = await read(amy, e.id);
      expect(history.map((h: any) => h.text)).toEqual(["Cat moved this expense into the group", "Ben added a receipt photo", "You added this expense"]);
      // It is the group's now: everyone there may see it, once.
      expect((await detail(ben, g)).expenses.map((x: any) => x.id)).toEqual([e.id]);
      await expect(move(amy, e.id, { groupId: g.id })).rejects.toMatchObject({ code: "expense_in_group" });
    });

    it("an expense of my own, and one with someone invited by email, can go too", async () => {
      const zoe = await makeUser("Zoe", { isPlaceholder: true });
      const g = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"], [zoe, "INVITED"]], "Own");
      await befriend(amy, zoe, "PENDING");
      const own = await outside(amy, [amy]);
      const shared = await outside(amy, [amy, zoe], { amountCents: 4000 });
      expect((await move(amy, own.id, { groupId: g.id })).groupId).toBe(g.id);
      expect((await move(amy, shared.id, { groupId: g.id })).groupId).toBe(g.id);
      expect(memberOf(await detail(ben, g), zoe).netCents).toBe(-2000);
      expect(memberOf(await detail(ben, g), amy).netCents).toBe(2000);
    });

    it("says who is in the way, and then changes nothing", async () => {
      const g = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"], [cat, "INVITED"]], "Partial");
      const e = await outside(amy, [amy, ben, cat, dan]);
      const mine = (await options(amy, e.id)).groups.find((x: any) => x.id === g.id);
      expect(mine).toMatchObject({ notInGroup: ["Dan"], notJoined: ["Cat"] });
      await expect(move(amy, e.id, { groupId: g.id })).rejects.toMatchObject({ code: "people_not_in_group", message: expect.stringContaining("Dan isn't in") });
      await edit(amy, e.id, { participants: [amy, ben, cat].map((u) => ({ userId: u.id })) });
      // Cat sees this debt today and would lose it until they join.
      await expect(move(amy, e.id, { groupId: g.id })).rejects.toMatchObject({ code: "people_not_joined" });
      expect(await read(cat, e.id)).toMatchObject({ groupId: null });
      await social.acceptGroupInvite(cat, g.id);
      expect((await move(amy, e.id, { groupId: g.id })).groupId).toBe(g.id);
      expect(await read(cat, e.id)).toMatchObject({ groupId: g.id, canEdit: true });
    });

    it("only people on the expense, only into their own groups, never over someone's change", async () => {
      const g = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"]], "Theirs");
      const e = await outside(amy, [amy, ben]);
      await expect(move(eve, e.id, { groupId: g.id })).rejects.toMatchObject({ status: 404 });
      await expect(options(eve, e.id)).rejects.toMatchObject({ status: 404 });
      const other = await makeGroup([[amy, "MEMBER"], [eve, "MEMBER"]], "Hidden");
      await expect(move(ben, e.id, { groupId: other.id })).rejects.toMatchObject({ code: "not_a_group_member" });
      expect(JSON.stringify(await options(ben, e.id))).not.toContain("Hidden");
      await edit(amy, e.id, { amountCents: 8000 });
      await expect(move(ben, e.id, { groupId: g.id, baseVersion: e.version })).rejects.toMatchObject({ code: "expense_version_conflict" });
      await ledger.deleteExpense(amy, e.id);
      await expect(move(ben, e.id, { groupId: g.id })).rejects.toMatchObject({ code: "expense_voided" });
      expect((await prisma.expense.findUnique({ where: { id: e.id } })).groupId).toBeNull();
    });

    it("two moves at once: one wins, and it is written down once", async () => {
      const [g1, g2] = [await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"]], "Race1"), await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"]], "Race2")];
      const e = await outside(amy, [amy, ben]);
      const done = await Promise.allSettled([move(amy, e.id, { groupId: g1.id }), move(ben, e.id, { groupId: g2.id })]);
      expect(done.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await prisma.activity.count({ where: { expenseId: e.id, type: "expense_moved" } })).toBe(1);
    });

    it("another currency keeps its amount and counts at its worth in the group", async () => {
      const g = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"]], "Money");
      const e = await outside(amy, [amy, ben], { currency: "EUR", amountCents: 10000 });
      const to = (await options(amy, e.id)).groups.find((x: any) => x.id === g.id);
      const moved = await move(amy, e.id, { groupId: g.id });
      expect(moved).toMatchObject({ currency: "EUR", amountCents: 10000 });
      const { convertCurrency } = await import("../lib/currency");
      expect(to.amountInGroupCents).toBe(convertCurrency(10000, "EUR", "USD"));
      const d = await detail(amy, g);
      expect(d.group.netCents).toBe(convertCurrency(5000, "EUR", "USD"));
      expect(d.settlePlan).toMatchObject([{ fromUserId: ben.id, toUserId: amy.id, amountCents: convertCurrency(5000, "EUR", "USD") }]);
    });
  });

  describe("moving from one friend to another", () => {
    it("the new friend takes over exactly that part, items and tip included", async () => {
      const e = await outside(amy, [amy, ben, cat], {
        splitMode: "items",
        items: [
          { description: "Van", amountCents: 6000, assignedToUserIds: [ben.id] },
          { description: "Snack", amountCents: 2000, assignedToUserIds: [amy.id, cat.id] },
        ],
        charges: [{ kind: "tip", label: "Tip", amountCents: 1000, allocation: "selected", selectedUserIds: [ben.id] }],
      });
      const before = fields(e);
      const catBefore = await nets(cat);
      const after = await move(amy, e.id, { fromUserId: ben.id, toUserId: dan.id });
      expect(fields(after)).toEqual({ [amy.id]: before[amy.id], [cat.id]: before[cat.id], [dan.id]: before[ben.id] });
      expect(after.items[0].assignedToUserIds).toEqual([dan.id]);
      expect(after.charges[0].selectedUserIds).toEqual([dan.id]);
      expect(after.amountCents).toBe(e.amountCents);
      expect(await nets(cat)).toEqual(catBefore);
      await expect(ledger.getExpense(ben, e.id)).rejects.toMatchObject({ status: 404 });
      // The next edit keeps the same numbers.
      expect(fields(await edit(dan, e.id, { notes: "Mine now", splitMode: "items" }))).toEqual(fields(after));
      // Ben hears it is no longer theirs, and not whose it is.
      expect((await messages(ben))[0]).toBe("Amy moved “Taxi” from you to someone else");
      expect((await messages(dan)).find((m: string) => m.includes("moved"))).toBe("Amy moved “Taxi” from Ben to you");
      const bens = (await getActivityFeed(ben, { take: 1 })).items[0];
      expect(bens.data.expenseId).toBeNull();
    });

    it("what they paid moves too, and typed shares stay with the part", async () => {
      const e = await outside(ben, [amy, ben], { mode: "percentage", participants: [{ userId: amy.id, value: 70 }, { userId: ben.id, value: 30 }] });
      const after = await move(amy, e.id, { fromUserId: ben.id, toUserId: cat.id });
      expect(after.paidBy.id).toBe(cat.id);
      expect(fields(after)).toEqual({ [amy.id]: 6300, [cat.id]: 2700 });
      expect(after.splitValues).toEqual({ [amy.id]: 70, [cat.id]: 30 });
    });

    it("refuses strangers, blocked people, my own part and people already on it", async () => {
      const e = await outside(amy, [amy, ben]);
      const fay = await makeUser("Fay");
      await expect(move(amy, e.id, { fromUserId: ben.id, toUserId: fay.id })).rejects.toMatchObject({ code: "participant_out_of_scope" });
      await befriend(amy, fay, "BLOCKED");
      await expect(move(amy, e.id, { fromUserId: ben.id, toUserId: fay.id })).rejects.toMatchObject({ code: "participant_out_of_scope" });
      await expect(move(amy, e.id, { fromUserId: amy.id, toUserId: cat.id })).rejects.toMatchObject({ status: 400 });
      await expect(move(amy, e.id, { fromUserId: ben.id, toUserId: ben.id })).rejects.toMatchObject({ status: 400 });
      const inGroup = await add(amy, group, [amy, ben]);
      await expect(move(amy, inGroup.id, { fromUserId: ben.id, toUserId: cat.id })).rejects.toMatchObject({ code: "expense_in_group" });
      expect(fields(await read(amy, e.id))).toEqual(fields(e));
    });
  });

  describe("someone who neither paid nor added it edits every part", () => {
    it.each([["outside groups, four people", false], ["in a group", true]])("%s", async (_, grouped) => {
      const people = [amy, ben, cat, dan];
      const e = grouped ? await add(amy, group, people) : await outside(amy, people);
      const four = people.map((u) => ({ userId: u.id }));
      const steps: [any, any][] = [
        [{ description: "Dinner out" }, { description: "Dinner out" }],
        [{ category: "Food" }, { category: "Food" }],
        [{ notes: "By the sea" }, { notes: "By the sea" }],
        [{ date: "2026-12-24" }, { date: expect.stringContaining("2026-12-24") }],
        [{ amountCents: 12000, participants: four }, { amountCents: 12000 }],
        [{ currency: "EUR" }, { currency: "EUR" }],
        // To someone who is not the editor.
        [{ paidById: ben.id, participants: four }, { paidBy: expect.objectContaining({ id: ben.id }) }],
        [{ mode: "shares", participants: [{ userId: amy.id, value: 1 }, { userId: ben.id, value: 1 }, { userId: cat.id, value: 2 }] }, { splitMode: "shares" }],
        [{ splitMode: "exact", participants: [{ userId: amy.id, value: 2000 }, { userId: ben.id, value: 4000 }, { userId: cat.id, value: 6000 }] }, { splitMode: "exact" }],
        [{
          splitMode: "items", participants: [amy, ben, cat].map((u) => ({ userId: u.id })),
          items: [{ description: "Fish", amountCents: 9000, assignedToUserIds: [amy.id, ben.id, cat.id] }],
          charges: [{ kind: "tax", label: "Tax", amountCents: 1000, allocation: "equal" }, { kind: "tip", label: "Tip", amountCents: 2000, allocation: "equal" }],
        }, { splitMode: "items", items: [expect.objectContaining({ description: "Fish" })], charges: [expect.objectContaining({ kind: "tax" }), expect.objectContaining({ kind: "tip" })] }],
      ];
      for (const [change, expected] of steps) {
        const saved = await edit(cat, e.id, { ...change, baseVersion: (await read(cat, e.id)).version });
        expect(saved).toMatchObject(expected);
        expect(Object.values(fields(saved)).reduce((a: number, b: any) => a + b, 0)).toBe(saved.amountCents);
      }
      await upload(cat, e.id);
      await ledger.addItem(cat, e.id, { description: "Bread", amountCents: 100 });
      const done = await read(amy, e.id);
      expect(done.receipts).toHaveLength(1);
      expect(done.items).toHaveLength(2);
      expect(done.history.filter((h: any) => h.actor.id === cat.id)).toHaveLength(steps.length + 2);
    });
  });

  describe("activity", () => {
    it("a group's feed is the person's own feed for that group, for everyone in it", async () => {
      const g = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"], [cat, "MEMBER"], [eve, "INVITED"]], "Feed");
      const dinner = await add(amy, g, [amy, ben], { description: "Supper" });
      await edit(ben, dinner.id, { amountCents: 10000 });
      await upload(ben, dinner.id);
      const gone = await add(ben, g, [amy, ben], { description: "Mistake" });
      await ledger.deleteExpense(ben, gone.id);
      const { settlement } = await (await ledger.createSettlement(ben, { fromUserId: ben.id, toUserId: amy.id, amountCents: 5000, currency: "USD", groupId: g.id })).json();
      await ledger.settlementAction(amy, settlement.id, "confirm");
      const taxi = await outside(amy, [amy, ben], { description: "Cab" });
      await edit(amy, taxi.id, { notes: "Before it moved" });
      await move(amy, taxi.id, { groupId: g.id });
      await social.acceptGroupInvite(eve, g.id);

      for (const u of [amy, ben, cat, eve]) {
        const own = (await getActivityFeed(u, { take: 500 })).items;
        const groups = (await getActivityFeed(u, { groupId: g.id, take: 500 })).items;
        expect(groups.length).toBeGreaterThan(5);
        expect(groups).toEqual(own.filter((i: any) => i.group?.id === g.id));
      }
      expect(await messages(cat, g)).toEqual(expect.arrayContaining([
        "Eve joined the group", "Amy moved “Cab” into the group", "Amy paid for “Cab”", "Ben paid Amy",
        "Ben deleted “Mistake”", "Ben added a receipt photo to “Supper”",
        "Ben edited “Supper”: changed the amount (USD 90.00 to USD 100.00)", "Amy paid for “Supper”",
      ]));
      // What happened before it moved stays between the people on it.
      expect((await messages(cat)).join()).not.toContain("Cab”: changed");
      expect((await messages(ben)).join()).toContain("Amy edited “Cab”: changed the notes");
      const supper = (await getActivityFeed(cat, { groupId: g.id, take: 50 })).items.find((i: any) => i.message.includes("paid for “Supper”"));
      expect(supper.data).toMatchObject({ amountCents: 10000, myShareCents: null, mine: false });
    });

    it("outsiders and invited people see nothing of a group", async () => {
      const g = await makeGroup([[amy, "MEMBER"], [dan, "INVITED"]], "Closed");
      await add(amy, g, [amy, dan], { description: "Secret" });
      for (const u of [ben, dan]) {
        expect((await messages(u)).join()).not.toContain("Secret");
        expect(await messages(u, g)).toEqual([]);
        expect((await account.groupActivityResponse(await bearer(u), g.id)).status).toBe(404);
      }
    });

    it("pages through without repeats or gaps, also when a page ends at a deletion", async () => {
      const g = await makeGroup([[amy, "MEMBER"], [ben, "MEMBER"]], "Pages");
      for (let i = 0; i < 3; i++) {
        const e = await add(amy, g, [amy, ben], { description: `Meal ${i}` });
        await edit(ben, e.id, { notes: "x" });
        await ledger.deleteExpense(amy, e.id);
        await ledger.restoreExpense(amy, e.id);
      }
      // Everything at one moment: the order must still be total.
      const at = new Date();
      await prisma.activity.updateMany({ where: { groupId: g.id }, data: { createdAt: at } });
      await prisma.expense.updateMany({ where: { groupId: g.id }, data: { createdAt: at } });
      const all = await (await account.groupActivityResponse(await bearer(amy, "?limit=100"), g.id)).json();
      expect(all.activity).toHaveLength(12);
      const seen: string[] = [];
      let cursor = "";
      for (let n = 0; n < 20; n++) {
        const response = await account.groupActivityResponse(await bearer(amy, `?limit=1${cursor && `&cursor=${encodeURIComponent(cursor)}`}`), g.id);
        expect(response.status).toBe(200);
        const page = await response.json();
        seen.push(...page.activity.map((a: any) => a.id));
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
      expect(seen).toEqual(all.activity.map((a: any) => a.id));
    });

    it("older app versions get only the kinds they know", async () => {
      const types = async (query: string) =>
        new Set((await (await account.activityResponse(await bearer(amy, query))).json()).activity.map((a: any) => a.type));
      const known = ["expense", "settlement", "friend_request_declined", "expense_deleted", "expense_restored"];
      expect([...(await types("?limit=100"))].filter((t: any) => !known.includes(t))).toEqual([]);
      expect([...(await types("?limit=100&events=all"))]).toEqual(expect.arrayContaining(["expense", "expense_edited", "expense_moved"]));
    });
  });
});
