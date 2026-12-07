import { describe, it, expect } from "vitest";
import {
  parseDeviceTokens, serializeDeviceTokens, upsertDeviceToken,
  removeDeviceToken, deviceTokenFor, legacyDeviceToken, MAX_DEVICE_TOKEN_ENTRIES,
} from "../lib/device";

// The device_token cookie carries one token per account ("<userId>.<token>"
// pairs). These are the pure codec rules behind the multi-account fix.
describe("device token cookie codec", () => {
  it("round-trips pairs through serialize/parse", () => {
    const entries = [
      { userId: "userA", token: "tok-a_1" },
      { userId: "userB", token: "tok-b-2" },
    ];
    expect(parseDeviceTokens(serializeDeviceTokens(entries))).toEqual(entries);
  });

  it("parses nothing from empty or pair-less values", () => {
    expect(parseDeviceTokens(undefined)).toEqual([]);
    expect(parseDeviceTokens("")).toEqual([]);
    expect(parseDeviceTokens("baretoken123")).toEqual([]); // legacy value: no pairs
    expect(parseDeviceTokens("~.~")).toEqual([]);
  });

  it("detects the legacy bare-token format only when it is really bare", () => {
    expect(legacyDeviceToken("abcDEF123_-")).toBe("abcDEF123_-");
    expect(legacyDeviceToken("userA.tok")).toBeNull();
    expect(legacyDeviceToken("userA.tok~userB.tok")).toBeNull();
    expect(legacyDeviceToken("")).toBeNull();
    expect(legacyDeviceToken(undefined)).toBeNull();
  });

  it("deviceTokenFor finds only the owner's token", () => {
    const entries = [{ userId: "userA", token: "ta" }, { userId: "userB", token: "tb" }];
    expect(deviceTokenFor(entries, "userA")).toBe("ta");
    expect(deviceTokenFor(entries, "userB")).toBe("tb");
    expect(deviceTokenFor(entries, "userC")).toBeNull();
  });

  it("upsert appends a new account and replaces (re-orders) an existing one", () => {
    let entries = upsertDeviceToken([], "userA", "ta1");
    entries = upsertDeviceToken(entries, "userB", "tb1");
    expect(entries).toEqual([{ userId: "userA", token: "ta1" }, { userId: "userB", token: "tb1" }]);
    entries = upsertDeviceToken(entries, "userA", "ta2");
    expect(entries).toEqual([{ userId: "userB", token: "tb1" }, { userId: "userA", token: "ta2" }]);
  });

  it("upsert evicts the oldest accounts beyond the cap", () => {
    let entries: { userId: string; token: string }[] = [];
    for (let i = 0; i < MAX_DEVICE_TOKEN_ENTRIES + 2; i++) {
      entries = upsertDeviceToken(entries, `user${i}`, `tok${i}`);
    }
    expect(entries.length).toBe(MAX_DEVICE_TOKEN_ENTRIES);
    expect(entries[0].userId).toBe("user2");
    expect(entries[entries.length - 1].userId).toBe(`user${MAX_DEVICE_TOKEN_ENTRIES + 1}`);
  });

  it("remove drops only that account's entry", () => {
    const entries = [{ userId: "userA", token: "ta" }, { userId: "userB", token: "tb" }];
    expect(removeDeviceToken(entries, "userA")).toEqual([{ userId: "userB", token: "tb" }]);
    expect(removeDeviceToken(entries, "userC")).toEqual(entries);
  });
});
