import { describe, it, expect } from "vitest";
import fs from "fs";

// ux-audit #226-#230: add-expense batch (pending payer, stale link
// notice, OCR-failure items section, picker pending pill + targets,
// coin legend name width).
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const form = read("components/AddExpenseForm.tsx");
const page = read("app/expenses/new/page.tsx");
const picker = read("components/ParticipantPicker.tsx");
const coin = read("components/SplitCoinPreview.tsx");
const controls = read("components/SplitControls.tsx");
const items = read("components/ScannedItems.tsx");
const actions = read("app/actions.ts");
const apiLedger = read("lib/api-v1-ledger.ts");

describe("add expense (#226-#230)", () => {
  it("#226 Paid by excludes pending non-participants, labels pending participants", () => {
    expect(form).toContain("!(p.pending || p.invited) || participantIds.includes(p.id)");
    expect(form).toContain('(request pending)');
    expect(form).toContain("not in the split — everyone in the split owes");
    expect(form).toContain("has not accepted your friend request yet");
  });
  it("#226 server rejects a pending non-participant payer (web + api v1)", () => {
    expect(read("lib/expense-access.ts")).toContain("scope.waiting.has(paidById) && !participantIds.includes(paidById)");
    expect(actions).toContain('problem === "payer_waiting"');
    expect(apiLedger).toContain("payer_pending_not_participant");
  });
  it("#226 share wording keys on identity, not payer", () => {
    expect(controls).toContain("person.id === meId");
    expect(controls).not.toContain("person.id === payerId\n                        ? \"your share\"");
  });
  it("#227 unresolvable friend/group link shows a neutral notice", () => {
    expect(page).toContain("friendLinkBroken");
    expect(page).toContain("groupLinkBroken");
    expect(page).toContain("could not be applied");
    expect(page).toContain("Choose who this expense is for below.");
  });
  it("#228 zero-item scan collapses Items to a manual-add action", () => {
    // #360: manual items are always available and Items is one of the
    // always-visible modes; there is no item-split toggle to collapse.
    expect(form).toContain("scanItems.length === 0");
    expect(form).toContain("Add items manually");
    expect(form).not.toContain("setUseItemSplit");
    expect(items).toContain("No items yet — add them above, scan a receipt, or pick another split mode.");
  });
  it("#229 picker note is a shrink-proof pill, email truncates alone, 44px controls", () => {
    expect(picker).toContain("shrink-0 rounded-full bg-neutral-100 px-2 py-0.5");
    expect(picker).not.toContain('[person.email, person.note].filter(Boolean).join(" · ")');
    expect(picker).toContain("flex h-11 w-11 items-center justify-center rounded-full");
    expect(picker).toContain("min-h-11 rounded-lg px-2 font-semibold text-brand-dark");
    expect(picker).toContain("min-h-11 rounded-lg px-2 font-semibold text-neutral-500");
  });
  it("#230 coin stacks above a full-width legend on mobile, names wrap", () => {
    expect(coin).toContain("flex flex-col items-center gap-3 sm:flex-row sm:gap-6");
    expect(coin).toContain("min-w-0 flex-1 break-words font-medium text-ink");
    expect(coin).not.toContain("min-w-0 flex-1 truncate font-medium text-ink");
  });
});
