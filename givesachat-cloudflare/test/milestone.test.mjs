import { describe, it, expect } from "vitest";
import { isMilestone } from "../../public/overlay/popups/modules/milestone.js";

/* ---------------------------------------------------------
   The century takeover is a 43-second, full-screen, audio
   event. Firing it when it should not is the expensive
   failure: it covers the stream, it cannot be cancelled from
   chat, and it devalues the real thing.

   So the boundaries are pinned, especially the ones that come
   from how Velora reports the count:

     counts.lifetime is ABSENT on some payloads, and Velora
     documents absent as meaning 1. buildClaimText renders 1
     accordingly — but isMilestone must never see "unknown"
     and treat it as a hundred.
--------------------------------------------------------- */

describe("isMilestone", () => {
  it("fires on exact multiples of 100", () => {
    for (const n of [100, 200, 300, 1000, 12300]) {
      expect(isMilestone(n)).toBe(true);
    }
  });

  it("does not fire on the numbers either side", () => {
    for (const n of [99, 101, 199, 201, 299, 301]) {
      expect(isMilestone(n)).toBe(false);
    }
  });

  /* ⭐ ZERO IS NOT A MILESTONE, and 0 % 100 === 0, so this
     needs the explicit >= 100 guard to be correct. */
  it("does not fire on zero", () => {
    expect(isMilestone(0)).toBe(false);
  });

  /* ⭐ THE ONE THAT MATTERS MOST. An absent count must never
     read as a milestone. */
  it("does not fire on a missing or unusable count", () => {
    for (const n of [null, undefined, "", NaN, Infinity, -Infinity]) {
      expect(isMilestone(n)).toBe(false);
    }
  });

  it("does not fire on a negative multiple", () => {
    expect(isMilestone(-100)).toBe(false);
  });

  it("accepts a numeric string, since payload values arrive as strings", () => {
    expect(isMilestone("100")).toBe(true);
    expect(isMilestone("150")).toBe(false);
  });

  it("does not fire on a non-integer near a multiple", () => {
    expect(isMilestone(100.5)).toBe(false);
    expect(isMilestone(99.999)).toBe(false);
  });
});
