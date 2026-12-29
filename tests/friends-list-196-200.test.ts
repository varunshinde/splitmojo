import { describe, it, expect } from "vitest";
import fs from "fs";

// ux-audit #196-#200: friends list scope honesty, settle action,
// send-request pending/copy, invited marker, request action layout.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const friends = read("app/friends/page.tsx");
const friend = read("app/friends/[id]/page.tsx");

describe("friends list (#196-#200)", () => {
  it("#196 scope subline when a group scope is nonzero, aria mirrored", () => {
    expect(friends).toContain('scopeRows.some((row) => row.key !== "outside")');
    expect(friends).toContain("By scope:");
    expect(friends).toContain("Scopes settle separately.");
  });
  it("#197 Settle up leads when any scope is nonzero", () => {
    expect(friends).toContain("scopeRows.length > 0");
    expect(friends).toContain("/settle?person=${f.id}&back=/friends");
    expect(friends).toContain(">Settle</Link>");
  });
  it("#198 Send request pending state and truthful copy", () => {
    expect(friends).toContain('pendingLabel="Sending…"');
    expect(friends).toContain("even before they accept");
    expect(friends).not.toContain("after accepting. If they");
    expect(friends).toContain("awaiting acceptance · you can split now");
  });
  it("#199 invited marker cannot truncate away (now its own subline, #307)", () => {
    expect(friends).toContain("invited · not signed up yet</span>");
    expect(friend).toContain("invited · not signed up yet</div>"); // #312: own subline, email shown once in header
  });
  it("#200 request actions one mobile row, desktop restored", () => {
    expect(friends).toContain("flex-col gap-y-2");
    expect(friends).toContain("md:contents");
  });
});
