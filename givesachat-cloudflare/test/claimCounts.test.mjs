import { describe, it, expect } from "vitest";
import {
  normaliseCountRow,
  placeFromBuiltInType
} from "../src/veloraClaimCounts.js";

/* ---------------------------------------------------------
   The shape of this endpoint has not been seen — it went live
   minutes before we called it, and Sage said ours might be the
   first real request. So these tests pin the TOLERANCE rather
   than one shape: whichever plausible spelling Velora chose,
   the parser reads it, and anything it cannot read is dropped
   rather than recorded as zero.

   ⚠️ The numbers here are invented test fixtures and are
   deliberately absurd (999, 42) so that none of them could ever
   be mistaken for real claim totals. A previous version of this
   leaderboard was seeded with figures from my own preview mock
   and read out live as though they were real.
--------------------------------------------------------- */
describe("normaliseCountRow", () => {
  it("reads the documented shape", () => {
    const row = normaliseCountRow({
      userId: "u-1",
      username: "net-TV",
      avatarUrl: "https://example.test/a.png",
      count: 999,
      firstAt: "2026-01-01T00:00:00.000Z",
      lastAt: "2026-12-01T00:00:00.000Z"
    });

    expect(row).toMatchObject({
      userId: "u-1",
      username: "net-TV",
      count: 999,
      avatar: "https://example.test/a.png"
    });
  });

  it("reads a nested user object", () => {
    const row = normaliseCountRow({
      user: { id: "u-2", displayName: "Dale-Bold", avatarUrl: "https://example.test/b.png" },
      total: 42
    });

    expect(row.userId).toBe("u-2");
    expect(row.username).toBe("Dale-Bold");
    expect(row.count).toBe(42);
  });

  it("accepts the other names a count might carry", () => {
    for (const key of ["count", "total", "redemptions", "lifetime", "times", "redemptionCount"]) {
      const row = normaliseCountRow({ userId: "u-3", username: "x", [key]: 42 });
      expect(row?.count, key).toBe(42);
    }
  });

  it("drops a row with no readable count rather than scoring it zero", () => {
    expect(normaliseCountRow({ userId: "u-4", username: "x" })).toBeNull();
    expect(normaliseCountRow({ userId: "u-4", username: "x", count: 0 })).toBeNull();
    expect(normaliseCountRow({ userId: "u-4", username: "x", count: "many" })).toBeNull();
  });

  it("drops a row with no id, since the board is keyed on it", () => {
    expect(normaliseCountRow({ username: "x", count: 42 })).toBeNull();
  });

  it("falls back to the id when the row carries no name", () => {
    expect(normaliseCountRow({ userId: "u-5", count: 42 }).username).toBe("u-5");
  });

  it("survives junk", () => {
    expect(normaliseCountRow(null)).toBeNull();
    expect(normaliseCountRow("nope")).toBeNull();
    expect(normaliseCountRow([])).toBeNull();
  });
});

describe("placeFromBuiltInType", () => {
  it("maps Velora's own answer", () => {
    expect(placeFromBuiltInType("first")).toBe("1st");
    expect(placeFromBuiltInType("second")).toBe("2nd");
    expect(placeFromBuiltInType("FIRST")).toBe("1st");
    expect(placeFromBuiltInType(" second ")).toBe("2nd");
  });

  it("is null for anything else, including the old null", () => {
    expect(placeFromBuiltInType(null)).toBeNull();
    expect(placeFromBuiltInType("")).toBeNull();
    expect(placeFromBuiltInType("third")).toBeNull();
    expect(placeFromBuiltInType("1st")).toBeNull();
  });
});
