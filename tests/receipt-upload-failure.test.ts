import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Regression: when the storage backend rejects the receipt upload (in
// production: Vercel Blob refusing private access on a public store),
// uploadReceiptForm must redirect back to the receipt page with a flash
// error — not throw an uncaught server error ("this page couldn't load").
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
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
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.42" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
// Storage backend rejects every save, exactly as production did.
vi.mock("@/lib/storage", () => ({
  storage: {
    save: async () => {
      throw new Error("Vercel Blob: Cannot use private access on a public store. The store must be configured with private access.");
    },
    remove: async () => {},
    read: async () => null,
  },
}));

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(600, 7)]);

run("receipt upload storage failure (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any, payer: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  let token = "";
  let expenseId = "";

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    authUtils = await import("../lib/auth-utils");
    payer = await prisma.user.create({ data: { name: "Payer", email: `ruf-payer-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    token = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(token), userId: payer.id, expiresAt: authUtils.sessionExpiry() } });
    const expense = await prisma.expense.create({
      data: {
        description: `ruf dinner ${suffix}`, amountInCents: 4200, paidById: payer.id,
        splits: { create: [{ userId: payer.id, amountOwedInCents: 4200 }] },
      },
    });
    expenseId = expense.id;
  }, 60000);

  afterAll(async () => {
    await prisma.expense.deleteMany({ where: { id: expenseId } }).catch(() => {});
    await prisma.activity.deleteMany({ where: { userId: payer.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: payer.id } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("uploadReceiptForm redirects with a flash error instead of throwing when storage rejects the save", async () => {
    jar.set("session", token);
    const fd = new FormData();
    fd.set("expenseId", expenseId);
    fd.set("receipt", new File([PNG], "receipt.png", { type: "image/png" }));
    await expect(actions.uploadReceiptForm(fd)).rejects.toThrow(/NEXT_REDIRECT .*error=receipt_upload_failed/);
    const e = await prisma.expense.findUnique({ where: { id: expenseId } });
    expect(e.receiptId).toBeNull();
  }, 30000);
});
