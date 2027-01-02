import { readFileSync } from "fs";
import { describe, it, expect } from "vitest";
import { validatePaymentHandles } from "../lib/payment-handoff";
import { flashText, isSettingsCard, settingsFlashUrl } from "../lib/flash";

// Midday Dec 25 reviewer-fixer batch: Activity history/labels/links
// (#276/#279/#280) and Settings feedback placement (#277/#278).

const read = (path: string) => readFileSync(path, "utf8");

describe("#277 payment-handle validation names every bad field", () => {
  it("reports each invalid field separately and keeps valid ones normalized", () => {
    const { normalized, errors } = validatePaymentHandles({
      venmo: "bad handle!",
      cashApp: "$goodname",
      paypal: "https://paypal.me/goodname",
      zelle: "not-an-email",
    });
    expect(Object.keys(errors).sort()).toEqual(["venmo", "zelle"]);
    expect(errors.venmo).toContain("Venmo");
    expect(errors.zelle).toContain("Zelle");
    expect(normalized.cashApp).toBe("goodname");
    expect(normalized.paypal).toBe("goodname");
  });

  it("blank clears, dashed phone normalizes to digits", () => {
    const { normalized, errors } = validatePaymentHandles({
      venmo: "",
      cashApp: "",
      paypal: "",
      zelle: "(415) 555-0132",
    });
    expect(errors).toEqual({});
    expect(normalized.venmo).toBeNull();
    expect(normalized.zelle).toBe("4155550132");
  });

  it("the form keeps typed values and previews the stored form", () => {
    const form = read("components/PaymentHandlesForm.tsx");
    expect(form).toContain("useActionState");
    expect(form).toContain("Will save as");
    expect(form).toContain("aria-invalid");
    expect(form).toContain("Nothing was saved");
  });
});

describe("#278 settings flash lands in the submitted card", () => {
  it("builds card-scoped redirect URLs and whitelists card keys", () => {
    expect(settingsFlashUrl("delete-account", "error", "delete_password_wrong")).toBe(
      "/settings?error=delete_password_wrong&card=delete-account#delete-account",
    );
    expect(isSettingsCard("trusted-devices")).toBe(true);
    expect(isSettingsCard("evil")).toBe(false);
    expect(isSettingsCard(undefined)).toBe(false);
  });

  it("delete-account copy is distinct from change-password copy", () => {
    expect(flashText("delete_password_wrong", "error")).toContain("account was not deleted");
    expect(flashText("current_password_wrong", "error")).toContain("password is unchanged");
  });

  it("every settings card has a stable id and actions redirect to their card", () => {
    const page = read("app/settings/page.tsx");
    for (const id of ["profile", "payment-handles", "change-password", "trusted-devices", "default-split", "delete-account"]) {
      expect(page).toContain(`id="${id}"`);
    }
    const actions = read("app/actions.ts") + read("app/auth-actions.ts");
    expect(actions).not.toContain('flashUrl("/settings"');
    expect(actions).toContain('settingsFlashUrl("trusted-devices"');
    expect(actions).toContain('settingsFlashUrl("delete-account"');
  });
});

describe("#276/#279/#280 activity feed", () => {
  const page = read("components/ActivityList.tsx");

  it("#276 load-older is bounded, measured, and footered", () => {
    expect(page).toContain("MAX_SHOW = 1000");
    expect(read("lib/activity-feed.ts")).toContain("take: take + 1");
    expect(page).toContain("Showing your latest");
    expect(page).toContain("Show older entries");
    expect(page).toContain("reached the start of your history");
  });

  it("#279 amounts are labeled and your share is on the row", () => {
    expect(page).toContain("expense total");
    expect(page).toContain("data-activity-amount-label");
    expect(page).toContain("your share ${formatMoney(myShareCents");
    expect(page).toContain("not split with you");
  });

  it("#280 titles link to context, money action is 44px, edit links are named", () => {
    expect(page).toContain("Open expense");
    expect(page).toContain("Confirm or reject {formatMoney(amountCents");
    expect(page).toContain("inline-flex min-h-11 items-center font-semibold text-brand");
    expect(read("app/activity/page.tsx")).toContain('buttonClass("primary", "mt-2")');
    for (const path of ["components/ActivityList.tsx", "app/friends/[id]/page.tsx", "app/groups/[id]/page.tsx", "components/InsightsExplorer.tsx"]) {
      expect(read(path)).toContain("label={`");
    }
    expect(read("components/EditExpenseLink.tsx")).toContain("Edit expense: ${label}");
  });
});
