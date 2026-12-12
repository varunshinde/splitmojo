import { describe, it, expect, beforeEach } from "vitest";
import { setPendingScan, peekPendingScan, takePendingScan, clearPendingScan, type PendingScan } from "../lib/scan-handoff";

function fakeScan(name: string): PendingScan {
  return {
    file: new File(["x"], name, { type: "image/jpeg" }),
    previewUrl: `blob:${name}`,
    parsed: { items: [], totalInCents: 100, merchant: "Cafe", date: null },
    ocrFailed: false,
  };
}

describe("scan handoff", () => {
  beforeEach(() => clearPendingScan());

  it("stores, peeks, and consumes exactly once", () => {
    const scan = fakeScan("a.jpg");
    setPendingScan(scan);
    expect(peekPendingScan()).toBe(scan);
    expect(takePendingScan()).toBe(scan);
    expect(takePendingScan()).toBeNull();
    expect(peekPendingScan()).toBeNull();
  });

  it("replacing a pending scan keeps only the newest", () => {
    setPendingScan(fakeScan("old.jpg"));
    const next = fakeScan("new.jpg");
    setPendingScan(next);
    expect(takePendingScan()).toBe(next);
  });

  it("clear drops the pending scan", () => {
    setPendingScan(fakeScan("a.jpg"));
    clearPendingScan();
    expect(peekPendingScan()).toBeNull();
  });
});
