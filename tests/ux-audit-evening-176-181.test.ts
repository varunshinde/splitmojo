import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { coinPillFontSize, coinTextEmWidth } from "../lib/coin-pill";
import { parseAuthFormEcho, serializeAuthFormEcho } from "../lib/auth-form-echo";
import { formatMoney } from "../lib/format";

// Evening ux-audit batch #176-#181 (2026-12-17).

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("#181 coin center pill sizing", () => {
  // Every coin surface: [coin diameter, max font, padding total].
  // [name, diameter, max font, padding, carries a direction sign]
  const surfaces = [
    ["dashboard", 220, 18, 20, true],
    ["friend", 144, 15, 20, true],
    ["group", 128, 15, 20, true],
    ["add-expense preview", 112, 16, 20, false],
    ["insights donut hole", 109, 15, 0, false],
  ] as const;
  const amounts = [0, 999, 99_999, 999_999, 9_999_999, 12_345_678, -12_345_678];

  it("exact amount fits inside every coin up to 123,456.78, either sign", () => {
    for (const [name, size, maxFont, padding, signed] of surfaces) {
      for (const cents of amounts) {
        const text = `${signed && cents > 0 ? "+" : signed && cents < 0 ? "−" : ""}${formatMoney(Math.abs(cents), "USD")}`;
        const font = coinPillFontSize(text, size, maxFont, padding);
        const pillWidth = coinTextEmWidth(text) * font + padding;
        expect(pillWidth, `${name} ${text}`).toBeLessThanOrEqual(size * 0.92);
        expect(font, `${name} ${text}`).toBeGreaterThanOrEqual(10);
      }
    }
  });

  it("ordinary amounts keep the full-size type", () => {
    expect(coinPillFontSize("+USD 42.50", 220, 18, 20)).toBe(18);
    expect(coinPillFontSize("+USD 42.50", 144, 15, 20)).toBe(15);
    // The 112px preview coin steps down earliest — its pill was already
    // nearly coin-width at full size.
    expect(coinPillFontSize("USD 42.50", 112, 16, 20)).toBe(14.5);
  });

  it("type steps down as the amount grows, never up", () => {
    const fonts = amounts.map((cents) =>
      coinPillFontSize(`+${formatMoney(Math.abs(cents), "USD")}`, 128, 15, 20),
    );
    for (let i = 1; i < fonts.length; i++) expect(fonts[i]).toBeLessThanOrEqual(fonts[i - 1]);
  });

  it("all coin centers use the shared pill / helper with nowrap", () => {
    for (const path of [
      "components/SplitCoin.tsx",
      "components/SplitCoinPreview.tsx",
      "app/friends/[id]/page.tsx",
      "app/groups/[id]/page.tsx",
    ]) {
      expect(read(path), path).toContain("CoinCenterPill");
    }
    expect(read("components/Coins.tsx")).toContain("whitespace-nowrap font-bold");
    expect(read("components/InsightsExplorer.tsx")).toContain("coinPillFontSize");
  });
});

describe("#176 landing simplify examples conserve nets", () => {
  const page = read("app/page.tsx");

  function nets(rows: Array<[string, string, number]>): Map<string, number> {
    const out = new Map<string, number>();
    for (const [from, to, cents] of rows) {
      out.set(from, (out.get(from) ?? 0) - cents);
      out.set(to, (out.get(to) ?? 0) + cents);
    }
    return out;
  }

  it("spotlight: six before IOUs net exactly to the two after payments", () => {
    const strings = [...page.matchAll(/"([A-Za-z]+) → ([A-Za-z]+) \$(\d+)"/g)].map(
      (m) => [m[1], m[2], Number(m[3]) * 100] as [string, string, number],
    );
    expect(strings).toHaveLength(8); // six before + two after
    expect(nets(strings.slice(6))).toEqual(nets(strings.slice(0, 6)));
    expect(page).toContain("Six IOUs in, two payments out.");
  });

  it("hero mock: simplified rows are the live demo balances (#293 supersedes the 3-expense mock)", () => {
    const expenses = [...page.matchAll(/\{ name: "(\w+)", what: "[^"]+", amt: "\$([\d.]+)"/g)].map(
      (m) => [m[1], Math.round(Number(m[2]) * 100)] as [string, number],
    );
    expect(expenses).toHaveLength(3);
    // Hero shows 3 of the demo's 5 expenses; balances are the demo's
    // full simplified set (nets: You +7032, Maya -4368, Leo -697,
    // Priya -1967), so rows net to those, not to the subset alone.
    const expected = new Map([["You", 7032], ["Maya", -4368], ["Leo", -697], ["Priya", -1967]]);
    const rows = [...page.matchAll(/<span>(\w+) pays? (\w+)<\/span><span className="font-semibold text-owe">\$([\d.]+)<\/span>/g)].map(
      (m) => [m[1], m[2], Math.round(Number(m[3]) * 100)] as [string, string, number],
    );
    expect(rows).toHaveLength(3);
    expect(nets(rows)).toEqual(expected);
  });
});

describe("#177 landing demo mobile rows and targets", () => {
  const demo = read("components/DemoPlayground.tsx");
  it("remove control is labelled and 44px; description does not truncate", () => {
    expect(demo).toContain("aria-label={`Remove ${e.desc}`}");
    expect(demo).toContain("min-h-11 min-w-11");
    expect(demo).not.toContain('className="truncate text-sm font-medium">{e.desc}');
    expect(demo).toContain("break-words text-sm font-medium");
  });
  it("tabs, inputs and selects carry 44px mobile targets", () => {
    expect(demo).toContain("inline-flex min-h-11 items-center rounded-full");
    expect(demo).toContain('aria-label="Expense description"');
    expect(demo).toContain('aria-label="Paid by"');
  });
});

describe("#178 auth form echo", () => {
  it("round-trips name and email, capped and control-stripped", () => {
    const raw = serializeAuthFormEcho({ name: "Alex\u0007 Rivera", email: "alex@example.com" });
    expect(parseAuthFormEcho(raw)).toEqual({ name: "Alex Rivera", email: "alex@example.com" });
    const long = parseAuthFormEcho(
      serializeAuthFormEcho({ name: "n".repeat(500), email: "e".repeat(500) }),
    );
    expect(long.name).toHaveLength(100);
    expect(long.email).toHaveLength(254);
  });
  it("crafted or missing cookie values prefill nothing unsafe", () => {
    expect(parseAuthFormEcho(undefined)).toEqual({ name: "", email: "" });
    expect(parseAuthFormEcho("not json")).toEqual({ name: "", email: "" });
    expect(parseAuthFormEcho('{"name":42,"email":null}')).toEqual({ name: "", email: "" });
  });
  it("echo rides a cookie, never the redirect URL, and never the password", () => {
    const actions = read("app/auth-actions.ts");
    expect(actions).toContain("AUTH_FORM_ECHO_COOKIE");
    expect(actions).not.toMatch(/flashUrl\([^)]*(echo|&email=)/);
    expect(actions).not.toContain("serializeAuthFormEcho({ password");
    for (const path of ["app/login/page.tsx", "app/signup/page.tsx"]) {
      expect(read(path), path).toContain("parseAuthFormEcho");
      expect(read(path), path).toContain("defaultValue={echo.email}");
    }
  });
});

describe("#179 branded 404 and #180 header targets", () => {
  it("not-found page offers onward links with a page title", () => {
    const page = read("app/not-found.tsx");
    expect(page).toContain("Page not found");
    expect(page).toContain('href="/"');
    expect(page).toContain('href="/login"');
    expect(page).toContain("Page not found · SplitMojo");
  });
  it("logo and Log in are 44px mobile targets with an accessible name", () => {
    const layout = read("app/layout.tsx");
    expect(layout).toContain('aria-label="SplitMojo home"');
    expect(layout).toContain("min-h-11 min-w-11");
    expect(layout).toContain("inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-1"); // #290: px-2 returns at 390px
  });
});
