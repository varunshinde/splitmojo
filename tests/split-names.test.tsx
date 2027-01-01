import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import { SplitParticipantRows, type SplitMode } from "../components/SplitControls";
import { Input } from "../components/ui/ui";
import { ScannedItems, newScanItemDraft, scanItemsError } from "../components/ScannedItems";

// Owner-reported defect: selecting anything other than Equal made
// participant names disappear, so it was unclear whose share was being
// edited. Root cause was the shared Input's w-full fighting the row's
// w-24 (stylesheet-order coin flip) and squeezing the name out. These
// tests pin both halves: names render in every mode, and an explicit
// width class suppresses the default w-full.

const people = [
  { id: "me", name: "You", email: "me@example.com" },
  { id: "maya", name: "Maya Kapoor", email: "maya@example.com" },
  { id: "arjun", name: "Arjun Mehta", email: "arjun@example.com" },
];

describe("split participant names in every mode", () => {
  for (const mode of ["equal", "exact", "percentage", "shares"] as SplitMode[]) {
    it(`shows every participant name in ${mode} mode`, () => {
      const html = renderToString(
        <SplitParticipantRows
          people={people}
          selectedIds={["me", "maya", "arjun"]}
          mode={mode}
          amountCents={9000}
          currency="USD"
          values={{}}
          onValuesChange={() => {}}
          payerId="me"
          meId="me"
        />,
      );
      expect(html).toContain("You");
      expect(html).toContain("Maya Kapoor");
      expect(html).toContain("Arjun Mehta");
      if (mode !== "equal") {
        // The per-person input is labelled with the person's name too.
        expect(html).toContain("Maya Kapoor");
        expect(html).toMatch(/aria-label="[^"]*Maya Kapoor"/);
      }
    });
  }

  it("explicit width class suppresses Input's default w-full", () => {
    const narrow = renderToString(<Input className="w-24 text-right" />);
    expect(narrow).toContain("w-24");
    expect(narrow).not.toContain("w-full");
    const plain = renderToString(<Input />);
    expect(plain).toContain("w-full");
  });
});

describe("scanned item rows", () => {
  it("renders item names, amounts, assignees and reconciliation", () => {
    const items = [
      { ...newScanItemDraft("Latte", 550), assignedIds: ["maya"] },
      newScanItemDraft("Croissant", 475),
    ];
    const html = renderToString(
      <ScannedItems
        items={items}
        onItemsChange={() => {}}
        participants={people}
        totalCents={1200}
        currency="USD"
      />,
    );
    expect(html).toContain("Latte");
    expect(html).toContain("Croissant");
    expect(html).toContain("Maya Kapoor");
    expect(html).toContain("Everyone");
    // #360: no items on/off toggle — Items is a split mode.
    expect(html).not.toContain("Split by these items");
    // Items 10.25 of 12.00 total: remainder note present.
    expect(html).toContain("tax, tip and fees");
  });

  it("scanItemsError allows over-total (composition choice) and blocks empty item splits", () => {
    const over = [newScanItemDraft("Feast", 5000)];
    // #360: items over the total offer resolutions, not a dead end.
    expect(scanItemsError({ items: over, totalCents: 4000, participantCount: 2 })).toBeNull();
    expect(scanItemsError({ items: [], totalCents: 4000, participantCount: 2 })).toMatch(/at least one item/);
    expect(scanItemsError({ items: over, totalCents: 6000, participantCount: 2 })).toBeNull();
  });
});
