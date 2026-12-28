import { describe, it, expect } from "vitest";
import fs from "fs";

// ux-audit #306-#310: friends page small-phone overflow, email-only
// identity, mini-coin magnitude, add-friend error echo, focus rings.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const friends = read("app/friends/page.tsx");
const actions = read("app/actions.ts");
const avatar = read("components/Avatar.tsx");
const ui = read("components/ui/ui.tsx");

describe("friends list (#306-#310)", () => {
  it("#306 actions form a 2x2 grid below 390px, one row above, desktop contents", () => {
    expect(friends).toContain("max-[389px]:grid max-[389px]:grid-cols-2");
    expect(friends).toContain("max-[389px]:[&_button]:w-full");
    expect(friends).toContain("md:contents");
    // Incoming-request cluster wraps instead of clipping.
    expect(friends).toContain("flex flex-wrap items-center gap-1 md:contents");
    expect(friends).not.toContain("flex-nowrap items-center gap-1");
  });

  it("#307 email-only people: email once, neutral avatar, no invented initials", () => {
    expect(friends).toContain('glyph="@"');
    expect(avatar).toContain("glyph ?? initialsFor(name)");
    expect(friends).toContain("break-all text-base font-medium\">{f.email}");
    expect(friends).toContain("invited · not signed up yet");
    // The placeholder branch never renders the email a second time.
    const placeholder = friends.slice(friends.indexOf("f.isPlaceholder ?"), friends.indexOf(") : (", friends.indexOf("f.isPlaceholder ?")));
    expect(placeholder.match(/\{f\.email\}/g)).toHaveLength(1);
  });

  it("#309 add-friend errors echo the typed email via cookie, notices never do", () => {
    expect(actions).toContain("FRIEND_ADD_ECHO_COOKIE");
    expect(actions).toContain('errorBack("invalid_email")');
    expect(actions).toContain('errorBack("own_email")');
    expect(actions).toContain('errorBack("friend_add_throttled")');
    expect(friends).toContain("defaultValue={addEmailEcho}");
    expect(friends).toContain("sp.error ? parseAuthFormEcho");
    // Identical-outcome rule: the sent notice carries no echo.
    expect(actions).not.toContain('flashUrl("/friends", "notice", "friend_request_sent",');
  });

  it("#310 row links share the 2px brand focus outline; inputs ring full-strength", () => {
    expect(friends).toContain("focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand");
    expect(ui).not.toContain("ring-brand/30");
    expect(ui.match(/focus:ring-brand/g)).toHaveLength(3);
  });
});
