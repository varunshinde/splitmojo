import { describe, it, expect } from "vitest";
import fs from "fs";
import { parseThemePreference, resolveTheme, THEME_INIT_SCRIPT } from "../lib/theme";

// ux-audit #155: dark mode is a token remap under html.dark with a
// Light/Dark/System toggle (default System), applied before paint.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const globals = read("app/globals.css");
const layout = read("app/layout.tsx");

describe("theme preference logic (#155)", () => {
  it("defaults to system for anything unrecognized", () => {
    expect(parseThemePreference(null)).toBe("system");
    expect(parseThemePreference("bogus")).toBe("system");
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
  });
  it("system follows the OS, explicit choices win", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
  it("init script mirrors the same rule and cannot throw", () => {
    expect(THEME_INIT_SCRIPT).toContain("prefers-color-scheme: dark");
    expect(THEME_INIT_SCRIPT).toContain("try{");
    expect(THEME_INIT_SCRIPT).toContain('classList.add("dark")');
  });
});

describe("dark token remap (#155)", () => {
  it("html.dark flips surfaces/text/tints and sets color-scheme", () => {
    expect(globals).toContain("html.dark {");
    expect(globals).toContain("color-scheme: dark");
    expect(globals).toContain("--color-app: #0e1316");
    expect(globals).toContain("--color-white: #182027");
    expect(globals).toContain("--color-ink: #e9eef1");
  });
  it("brand/owe fills are never redefined in dark (coin stays exact)", () => {
    const dark = globals.slice(globals.indexOf("html.dark {"));
    expect(dark).not.toContain("--color-brand:");
    expect(dark).not.toContain("--color-owe:");
    expect(dark).not.toContain("--color-onbrand:");
  });
  it("layout applies the theme before paint and offers the toggle", () => {
    expect(layout).toContain("THEME_INIT_SCRIPT");
    expect(layout).toContain("suppressHydrationWarning");
    expect(layout).toContain("<ThemeToggle iconsOnly />"); // #216: header on desktop, icon row in phone account menu
    // CSP is nonce-based: without the nonce the browser blocks the
    // pre-paint script and logged-out pages never go dark.
    expect(layout).toContain('headers()).get("x-nonce")');
    expect(layout).toContain("nonce={nonce}");
    expect(read("components/ThemeToggle.tsx")).toContain("splitmojo-theme-change");
    expect(read("app/settings/page.tsx")).toContain("<ThemeToggle />");
  });
  it("no text-white remains to flip dark on brand fills", () => {
    for (const p of ["components/ui/ui.tsx", "components/Avatar.tsx"]) {
      expect(read(p)).not.toContain("text-white");
    }
    expect(read("components/ui/ui.tsx")).toContain("bg-brand text-onbrand");
  });
  it("logo gap follows the surface token", () => {
    const logo = read("components/LogoMark.tsx");
    expect(logo).toContain('stroke="currentColor"');
    expect(logo).toContain('fill="#1CC29F"');
    expect(logo).toContain('fill="#FF652F"');
    expect(layout).toContain('className="h-8 w-8 shrink-0 text-white"');
  });
});
