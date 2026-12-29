import { describe, it, expect } from "vitest";
import fs from "fs";

// ux-audit #203-#207: friend hero/legend reconciliation, placeholder
// overflow, pending banner, void-requested stacking, void confirm.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const friend = read("app/friends/[id]/page.tsx");
const group = read("app/groups/[id]/page.tsx");

describe("friend page (#203-#207)", () => {
  it("#203 pairwise net computed and reconciled next to the hero", () => {
    expect(friend).toContain("const pairwiseNetCents =");
    expect(friend).toContain("coveredForThem - coveredForMe + legendSettlements.paidCents - legendSettlements.receivedCents");
    expect(friend).toContain("The legend and History are pairwise: they add to");
    expect(friend).toContain("simplest plan, not person to person");
    expect(friend).not.toContain("direct ledger entry by entry");
    expect(friend).toContain("History shows the pairwise ledger between you two");
  });
  it("#204 unbreakable names wrap anywhere, amount stays whole", () => {
    // #312: header breaks at @/. boundaries for placeholder emails.
    expect(friend).toContain('className="text-2xl font-bold [overflow-wrap:break-word]"');
    expect(friend).toContain("w-full min-w-0 max-w-full flex-1");
    expect(friend).toContain('<span className="min-w-0 truncate">Pay {them}</span>');
  });
  it("#205 pending banner with direction-correct actions", () => {
    expect(friend).toContain('friendship.status === "PENDING"');
    expect(friend).toContain("Friend request pending —");
    expect(friend).toContain("acceptFriendForm");
    expect(friend).toContain("declineFriendForm");
    expect(friend).toContain("cancelFriendRequestForm");
    // Decline deletes the friendship: confirm names the balance and
    // must not redirect back to this page (it would 404).
    expect(friend).toContain("still stands");
    const declineForm = friend.slice(friend.indexOf("action={declineFriendForm}"), friend.indexOf(">Decline</ConfirmButton>"));
    expect(declineForm).not.toContain('name="back"');
  });
  it("#206 void-requested explanation stacks above nowrap buttons", () => {
    expect(friend).toContain("asked to void this settlement. It keeps counting unless you agree.</p>");
    expect(friend).toContain('className="whitespace-nowrap px-2.5 py-1 text-xs">Agree to void</Button>');
    expect(friend).toContain('variant="secondary" className="whitespace-nowrap px-2.5 py-1 text-xs">Keep it</Button>');
    expect(group).toContain('className="whitespace-nowrap px-2.5 py-1 text-xs">Agree to void</Button>');
  });
  it("#207 Request void confirms first on friend and group rows", () => {
    expect(friend).toContain("to void this settlement?");
    expect(friend).toContain("It keeps counting until they agree, and you can withdraw the request.");
    expect(group).toContain("to void this settlement?");
    expect(friend).not.toContain('hover:text-red-700">Request void</Button>');
    expect(group).not.toContain('hover:text-red-700">Request void</Button>');
  });
});
