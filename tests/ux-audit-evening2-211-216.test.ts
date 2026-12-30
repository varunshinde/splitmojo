import { describe, it, expect } from "vitest";
import fs from "fs";

// ux-audit #211-#216 evening batch: theme icons/header/menu dismissal,
// group name repetition, name wrapping, groups list, solo empty state,
// local joined dates.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const layout = read("app/layout.tsx");
const toggle = read("components/ThemeToggle.tsx");
const menu = read("components/AccountMenu.tsx");
const group = read("app/groups/[id]/page.tsx");
const groups = read("app/groups/page.tsx");

describe("#216 theme + account menu", () => {
  it("icon-only toggle keeps words as aria-label/title", () => {
    expect(toggle).toContain("iconsOnly");
    expect(toggle).toContain("aria-label={iconsOnly ? `${option.label} theme` : undefined}");
    expect(toggle).toContain("title={iconsOnly ? `${option.label} theme` : undefined}");
    expect(toggle).toContain('role="radio"');
  });
  it("desktop header has theme, phone menu copy is md:hidden, no details", () => {
    expect(layout).toContain('<div className="hidden md:block">');
    expect(layout).toContain("<ThemeToggle iconsOnly />");
    expect(layout).not.toContain("<details");
    expect(menu).toContain("md:hidden");
    expect(menu).toContain("<ThemeToggle compact iconsOnly />");
  });
  it("menu closes on outside click, Escape+focus, navigation", () => {
    expect(menu).toContain('document.addEventListener("mousedown", onDown)');
    expect(menu).toContain('e.key === "Escape"');
    expect(menu).toContain("buttonRef.current?.focus()");
    expect(menu).toContain("usePathname");
    expect(menu).toContain("aria-expanded={open}");
    const add = read("components/AddExpenseMenu.tsx");
    expect(add).toContain("createPortal");
    expect(add.match(/useEffect\(\(\) => \{ setOpen\(false\); \}, \[pathname\]\)/g)?.length).toBe(2);
  });
  it("settings keeps worded toggle", () => {
    expect(read("app/settings/page.tsx")).toContain("<ThemeToggle />");
  });
});

describe("#211-#215 group pages", () => {
  it("group name not repeated in subtitle/eyebrow/settle copy", () => {
    expect(group).toContain("line-clamp-2");
    expect(group).toContain("Your share of this group");
    expect(group).not.toContain("Your share of {group.name}");
    expect(group).not.toContain("in ${group.name}`}");
  });
  it("coin and Everyone names wrap, amounts stay exact", () => {
    expect(group).toContain("min-h-8 max-w-24 break-words");
    // #324: invited email truncates on one line instead of break-all.
    expect(group).toContain("w-24 max-w-24 truncate");
    expect(group).toContain("wrapName");
    expect(read("components/BalanceViz.tsx")).toContain("wrapName = false");
  });
  it("groups list wraps and pluralizes, counts invited", () => {
    expect(groups).toContain("break-words text-base font-medium");
    expect(groups).toContain('member{g.members.filter');
    expect(groups).toContain("invited");
    expect(groups).not.toContain("} members ·");
  });
  it("solo empty state is strictly gated", () => {
    expect(group).toContain('group.members.filter((m) => m.status === "MEMBER").length === 1');
    // #324: pending invites keep the invite-first state; the gate is
    // one accepted member and no expenses/settlements.
    expect(group).toContain("Waiting for your invitation to be accepted");
    expect(group).toContain("group.expenses.length === 0 && group.settlements.length === 0");
    expect(group).toContain("Invite people to split with");
  });
  it("joined date is viewer-local and uniform for self", () => {
    expect(group).toContain("<LocalDate iso={m.joinedAt.toISOString()} />");
    expect(group).not.toContain("m.userId === me.id ? m.user.email");
    expect(group).toContain("not signed up yet");
    const local = read("components/LocalDate.tsx");
    expect(local).toContain("getFullYear()");
    expect(local).toContain("<time dateTime={iso}>");
  });
});
