import { describe, expect, it } from "vitest";
import { initialsFor } from "@/lib/avatar";
import { initials } from "@/lib/format";

describe("initialsFor", () => {
  it("uses first + last name letters", () => {
    expect(initialsFor("Priya Nair")).toBe("PN");
    expect(initialsFor("Maya Kapoor")).toBe("MK");
    expect(initialsFor("Mary Jane Watson")).toBe("MW");
  });

  it("ignores parenthetical suffixes like (demo)", () => {
    expect(initialsFor("Priya Nair (demo)")).toBe("PN");
    expect(initialsFor("Maya Kapoor (demo)")).toBe("MK");
    expect(initialsFor("Sara Thomas [demo]")).toBe("ST");
    expect(initialsFor("(demo) Rohan Shah")).toBe("RS");
  });

  it("single-word names give one letter", () => {
    expect(initialsFor("You")).toBe("Y");
    expect(initialsFor("Leo")).toBe("L");
    expect(initialsFor("madonna")).toBe("M");
  });

  it("handles hyphenated and apostrophe names", () => {
    expect(initialsFor("Mary-Jane Watson")).toBe("MW");
    expect(initialsFor("Jean-Luc Picard")).toBe("JP");
    expect(initialsFor("Mary-Jane")).toBe("MJ");
    expect(initialsFor("Miles O'Brien")).toBe("MO");
  });

  it("tolerates extra spaces and non-letter tokens", () => {
    expect(initialsFor("  Priya   Nair  ")).toBe("PN");
    expect(initialsFor("Priya 2 Nair")).toBe("PN");
    expect(initialsFor("Dr. Priya Nair")).toBe("DN");
  });

  it("derives initials from email placeholders", () => {
    expect(initialsFor("priya.nair@example.com")).toBe("PN");
    expect(initialsFor("maya_kapoor@example.com")).toBe("MK");
    expect(initialsFor("rohan@example.com")).toBe("R");
  });

  it("keeps non-Latin first letters intact", () => {
    expect(initialsFor("अर्जुन मेहता")).toBe("अमे");
    expect(initialsFor("Élodie Durand")).toBe("ÉD");
    expect(initialsFor("李小龍")).toBe("李");
  });

  it("falls back to ? for empty or letter-free input", () => {
    expect(initialsFor("")).toBe("?");
    expect(initialsFor("   ")).toBe("?");
    expect(initialsFor("(demo)")).toBe("?");
    expect(initialsFor("123 456")).toBe("?");
  });

  it("lib/format re-export is the same helper", () => {
    expect(initials("Priya Nair (demo)")).toBe("PN");
  });
});
