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
  it("fires on 100", () => {
    expect(isMilestone(100)).toBe(true);
  });

  /* ⭐ NOT EVERY HUNDREDTH — 100 and nothing else.

     The original brief was "100, 200, 300 etc", but the clip
     Benon recorded says "100 times", so at the 200th the audio
     would contradict the card announcing it. Confirmed with
     him on 10 Dec: the reward is for reaching 100 and there is
     no 200.

     This is the test that stops the old modulo behaviour
     creeping back. */
  it("does NOT fire on later hundreds", () => {
    for (const n of [200, 300, 1000, 12300]) {
      expect(isMilestone(n)).toBe(false);
    }
  });

  it("does not fire on the numbers either side", () => {
    for (const n of [99, 101, 199, 201]) {
      expect(isMilestone(n)).toBe(false);
    }
  });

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

  it("does not fire on a non-integer near 100", () => {
    expect(isMilestone(100.5)).toBe(false);
    expect(isMilestone(99.999)).toBe(false);
  });
});
