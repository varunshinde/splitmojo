import { describe, it, expect } from "vitest";
import fs from "fs";
import { SUPPORTED_CURRENCIES } from "../lib/currency";

// ux-audit #290-#294: public-pages cluster (320px header, currency
// claim, tap targets, hero/demo consistency, hero chips).
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const layout = read("app/layout.tsx");
const landing = read("app/page.tsx");
const authShell = read("components/AuthShell.tsx");
const demo = read("components/DemoPlayground.tsx");

describe("public header at 320px (#290)", () => {
  it("compacts below 390px with a short sign-up label, full label above", () => {
    expect(layout).toContain('className="min-[390px]:hidden">Sign up</span>');
    expect(layout).toContain('className="hidden min-[390px]:inline">Sign up free</span>');
    expect(layout).toContain("gap-1 min-[390px]:gap-2");
  });
  it("never shrinks a tap target or masks overflow", () => {
    expect(layout).not.toContain("overflow-x-hidden");
    expect(layout).toContain("min-h-11");
  });
});

describe("currency claim matches the registry (#291)", () => {
  it("derives the count instead of hardcoding a claim", () => {
    expect(landing).toContain("${SUPPORTED_CURRENCIES.length} currencies");
    expect(authShell).toContain("${SUPPORTED_CURRENCIES.length} currencies built in");
    expect(landing).not.toContain("100+ currencies");
    expect(authShell).not.toContain("100+ currencies");
    expect(SUPPORTED_CURRENCIES.length).toBe(50);
  });
});

describe("public link tap targets (#292)", () => {
  it("standalone/footer links get 44px targets with the md reset", () => {
    for (const page of [
      "app/login/page.tsx",
      "app/signup/page.tsx",
      "app/forgot-password/page.tsx",
      "app/verify-email/page.tsx",
      "app/page.tsx",
      "app/privacy/page.tsx",
    ]) {
      expect(read(page), page).toContain("min-h-11");
      expect(read(page), page).toContain("md:min-h-0");
    }
  });
  it("mid-sentence links grow the hit area without reflowing prose", () => {
    expect(read("app/reset-password/page.tsx")).toContain("py-[13px] -my-[13px]");
    expect(landing).toContain("py-[13px] -my-[13px]");
    expect(read("app/privacy/page.tsx")).toContain("py-[13px] -my-[13px]");
  });
});

describe("hero is a true subset of the demo (#293)", () => {
  it("shows 3 of the demo's 5 expenses with the same payers", () => {
    expect(landing).toContain("4 friends · 3 of 5 expenses");
    expect(landing).toContain('{ name: "You", what: "Airbnb — night 1", amt: "$210.00"');
    expect(landing).not.toContain("night 2");
    expect(demo).toContain('desc: "Airbnb — night 1", cents: 21000, paidBy: "you"');
  });
  it("hero balances are the demo's simplified set, to the cent", () => {
    // Demo nets: You +7032, Maya -4368, Leo -697, Priya -1967.
    expect(landing).toContain("<span>Maya pays You</span>");
    expect(landing).toContain("$43.68");
    expect(landing).toContain("<span>Priya pays You</span>");
    expect(landing).toContain("$19.67");
    expect(landing).toContain("<span>Leo pays You</span>");
    expect(landing).toContain("$6.97");
    expect(landing).not.toContain("$86.10");
  });
});

describe("hero chips stay off the card data (#294)", () => {
  it("chips overlap the top/bottom edges, never the amount column", () => {
    expect(landing).toContain("pointer-events-none absolute -top-10 right-4");
    expect(landing).toContain("pointer-events-none absolute -bottom-8 left-4");
    expect(landing).not.toContain("top-16");
    expect(landing).not.toContain("bottom-14");
  });
});
