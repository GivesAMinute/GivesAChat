import { describe, it, expect } from "vitest";
import { normalisePlatform, transformBeamMessage } from "../src/beamTransform.js";

/* ---------------------------------------------------------
   Beam names a platform differently from the platform itself,
   and has done three times. This replaces the hand-written
   alias-per-discovery approach, so the regressions it must not
   cause are tested alongside the cases it is meant to fix.
--------------------------------------------------------- */

describe("normalisePlatform", () => {
  it("fixes the two labels that actually cost us a debugging session", () => {
    expect(normalisePlatform("blazestream")).toBe("blaze");
    expect(normalisePlatform("arenasocial")).toBe("arena");
  });

  it("resolves Starvios under any plausible spelling", () => {
    for (const label of [
      "starvios",
      "starviostv",
      "starvios-tv",
      "starvios.tv",
      "starvios_tv",
      "starvios.com",
      "starvioslive",
      "starviossocial",
      "StarviosTV"
    ]) {
      expect(normalisePlatform(label)).toBe("starvios");
    }
  });

  /* Added Dec 2026. Beam's label for it is unconfirmed, which
     is exactly the case the suffix rule exists for — no alias
     entry was needed for any of these. */
  it("resolves AntiSlave under any plausible spelling", () => {
    for (const label of [
      "antislave",
      "antislavetv",
      "antislave-tv",
      "antislave.tv",
      "antislave.com",
      "antislavelive",
      "antislavestream",
      "AntiSlave"
    ]) {
      expect(normalisePlatform(label)).toBe("antislave");
    }
  });

  it("resolves Razo the same way, with no alias entries", () => {
    for (const label of ["razo", "razotv", "razo.tv", "razo-tv", "razolive"]) {
      expect(normalisePlatform(label)).toBe("razo");
    }
  });

  /* ⭐ THE REGRESSION THIS COULD CAUSE.

     "nimotv" is the platform's actual name. Stripping "tv"
     would give "nimo", which is nothing — so exact-match must
     be tried before any stripping. */
  it("does not dismantle a platform whose name ends in a suffix", () => {
    expect(normalisePlatform("nimotv")).toBe("nimotv");
  });

  it("passes an unknown label through untouched", () => {
    /* No artwork for it, so the overlay shows the Beam icon.
       Inventing a mapping would be worse than admitting that. */
    expect(normalisePlatform("somenewsite")).toBe("somenewsite");
    expect(normalisePlatform("twitchlikething")).toBe("twitchlikething");
  });

  it("never strips down to an empty string", () => {
    expect(normalisePlatform("tv")).toBe("tv");
    expect(normalisePlatform("live")).toBe("live");
  });

  it("defaults to beam when there is no label at all", () => {
    expect(normalisePlatform(null)).toBe("beam");
    expect(normalisePlatform("")).toBe("beam");
  });
});

describe("ignored platforms still ignored after normalising", () => {
  const frame = (senderType) => ({
    id: "m1",
    senderType,
    senderMeta: { displayName: "givesaminute", badges: [] },
    content: { ops: [{ insert: "hello" }] }
  });

  /* We pull these ourselves, so Beam's copy must be dropped or
     every message renders twice — the Arena bug exactly. */
  it("drops platforms we pull ourselves, under either spelling", () => {
    for (const label of ["velora", "arena", "arenasocial", "odysee", "bitchute"]) {
      expect(transformBeamMessage(frame(label))).toBe(null);
    }
  });

  it("still relays the platforms Beam is responsible for", () => {
    expect(transformBeamMessage(frame("kick"))?.platform).toBe("kick");
    expect(transformBeamMessage(frame("blazestream"))?.platform).toBe("blaze");
    expect(transformBeamMessage(frame("starviostv"))?.platform).toBe("starvios");
  });
});
