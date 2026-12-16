// Seeding/teardown helper for the Playwright smoke suite, run as a
// child process via tsx (`npx tsx e2e/seed.ts <seed|teardown> <stateFile>`).
//
// Why a child process: Playwright loads specs as CommonJS, which
// cannot load the app's ESM module graph (the generated Prisma client
// uses import.meta). tsx loads it the same way Vitest does.
//
// "seed" creates two verified users, an ACCEPTED friendship between
// them, and a DB session for each — the same recipe as the Vitest DB
// suites (lib/auth.ts + lib/auth-utils.ts): the Session row stores
// the SHA-256 hash of the token; the raw token goes in the browser's
// "session" cookie. All ids/tokens/names are written to the state
// file for the spec to read. The spec adds `groupId` to that file
// once the group exists; "teardown" deletes everything, children
// first, so the shared test database is left clean.
//
// DATABASE_URL must already point at splitmojo_test —
// playwright.config.ts guarantees that before any test runs.
import fs from "fs";
import { prisma } from "../lib/db";
import { generateSessionToken, hashToken, hashPassword, sessionExpiry } from "../lib/auth-utils";

type State = {
  suffix: string;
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

async function seed(stateFile: string) {
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const emailA = `e2e-a-${suffix}@example.com`;
  const emailB = `e2e-b-${suffix}@example.com`;
  const passwordHash = await hashPassword("e2e-smoke-password-1");
  const userA = await prisma.user.create({
    data: { name: `E2E Alice ${suffix}`, email: emailA, passwordHash, emailVerifiedAt: new Date() },
  });
  const userB = await prisma.user.create({
    data: { name: `E2E Bob ${suffix}`, email: emailB, passwordHash, emailVerifiedAt: new Date() },
  });
  // Friendship pairs are stored normalized (userAId < userBId).
  const [a, b] = userA.id < userB.id ? [userA.id, userB.id] : [userB.id, userA.id];
  await prisma.friendship.create({
    data: { userAId: a, userBId: b, status: "ACCEPTED", requestedById: userA.id },
  });
  // Pending settlement B -> A (ux-audit #71/#72): never counts until A
  // confirms, so it cannot disturb the balance assertions; the friend
  // ledger must show its amount and guard the Reject tap.
  await prisma.settlement.create({
    data: { fromUserId: userB.id, toUserId: userA.id, amountInCents: 3000, currency: "USD", status: "PENDING", recordedById: userB.id },
  });
  const tokenA = generateSessionToken();
  const tokenB = generateSessionToken();
  await prisma.session.createMany({
    data: [
      { tokenHash: hashToken(tokenA), userId: userA.id, expiresAt: sessionExpiry() },
      { tokenHash: hashToken(tokenB), userId: userB.id, expiresAt: sessionExpiry() },
    ],
  });
  const state: State = {
    suffix,
    nameA: userA.name,
    nameB: userB.name,
    emailA,
    emailB,
    groupName: `E2E Trip ${suffix}`,
    expenseDesc: `E2E team dinner ${suffix}`,
    userAId: userA.id,
    userBId: userB.id,
    tokenA,
    tokenB,
  };
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  console.log(`seeded e2e users ${emailA} / ${emailB}`);
}

async function teardown(stateFile: string) {
  if (!fs.existsSync(stateFile)) return;
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8")) as State;
  const userIds = [state.userAId, state.userBId].filter(Boolean);
  const groupId = state.groupId;
  // Dependency order: children first, users last.
  if (groupId) {
    await prisma.settlement.deleteMany({ where: { groupId } }).catch(() => {});
    await prisma.expenseSplit.deleteMany({ where: { expense: { groupId } } }).catch(() => {});
    await prisma.expenseItem.deleteMany({ where: { expense: { groupId } } }).catch(() => {});
    await prisma.expense.deleteMany({ where: { groupId } }).catch(() => {});
    await prisma.activity.deleteMany({ where: { groupId } }).catch(() => {});
    await prisma.groupMember.deleteMany({ where: { groupId } }).catch(() => {});
    await prisma.group.deleteMany({ where: { id: groupId } }).catch(() => {});
  }
  await prisma.settlement.deleteMany({
    where: { OR: [{ fromUserId: { in: userIds } }, { toUserId: { in: userIds } }] },
  }).catch(() => {});
  await prisma.activity.deleteMany({
    where: { OR: [{ userId: { in: userIds } }, { subjectId: { in: userIds } }] },
  }).catch(() => {});
  await prisma.friendship.deleteMany({
    where: { OR: [{ userAId: { in: userIds } }, { userBId: { in: userIds } }] },
  }).catch(() => {});
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
  fs.rmSync(stateFile, { force: true });
  console.log("e2e teardown complete");
}

async function main() {
  const [mode, stateFile] = process.argv.slice(2);
  if (!stateFile || (mode !== "seed" && mode !== "teardown")) {
    console.error("usage: tsx e2e/seed.ts <seed|teardown> <stateFile>");
    process.exit(2);
  }
  if (!process.env.DATABASE_URL?.includes("splitmojo_test")) {
    console.error("REFUSING: DATABASE_URL does not point at splitmojo_test");
    process.exit(1);
  }
  try {
    if (mode === "seed") await seed(stateFile);
    else await teardown(stateFile);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
