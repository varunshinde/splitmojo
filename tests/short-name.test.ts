import { describe, it, expect } from "vitest";
import { shortNameFor } from "../lib/avatar";
describe("shortNameFor (#130)", () => {
  it("keeps short names whole", () => {
    expect(shortNameFor("Arjun Mehta")).toBe("Arjun Mehta");
    expect(shortNameFor("Leo")).toBe("Leo");
  });
  it("shortens long names to first + last initial", () => {
    expect(shortNameFor("Alexandria Featherstonehaugh-Willoughby")).toBe("Alexandria F.");
    expect(shortNameFor("Priya Nair (demo) and Friends")).toBe("Priya Nair and Friends");
    expect(shortNameFor("E2E Bob mxqzsou78248")).toBe("E2E Bob mxqzsou78248");
  });
  it("never mangles a single long word or email placeholder", () => {
    expect(shortNameFor("Featherstonehaughwilloughby")).toBe("Featherstonehaughwilloughby");
    expect(shortNameFor("alexandria.featherstonehaugh@example.com")).toBe("alexandria F.");
  });
});
