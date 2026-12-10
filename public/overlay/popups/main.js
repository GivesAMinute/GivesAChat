// public/overlay/popups/main.js

/* ---------------------------------------------------------
   DO NOT put ?v= on these imports.

   It was tried, to defeat a stale cached module, and it broke
   audio completely on every URL.

   A module's identity is its URL. Importing the same file as
   "./modules/rewardSounds.js?v=27" here and as
   "./rewardSounds.js" from rewardRenderer.js loads it TWICE —
   two separate instances, each with its own state. So
   fetchRewardSounds() filled the sound map in one copy while
   playRewardSound() read an empty map in the other, and
   unlockAudioOnly() set audioUnlocked in one instance while
   rewardSounds.js checked it in another.

   Cache freshness is handled properly by public/_headers,
   which sets no-cache, must-revalidate on /overlay/*. If a
   stale module is ever suspected again, fix it there — never
   by making one importer's URL differ from another's.
--------------------------------------------------------- */

import _sharedPopups from "/overlay/shared/_sharedPopups.js";
import { scaleOverlay } from "/overlay/chat/modules/scale.js";

// ⭐ Unified initializer (DO WebSocket + Velora Events API)
import { setupPopupSocket } from "/overlay/popups/modules/websocketPopups.js";

// ⭐ ?opacity=none — see overlayTransparency.js
import { applyTransparency } from "/overlay/shared/overlayTransparency.js";


document.addEventListener("DOMContentLoaded", () => {
  // ⭐ CRITICAL: scale the popups overlay just like chat overlay
  // Without this, the popup renders off‑screen on non‑1920×1080 canvases
  scaleOverlay();

  /* This overlay already declares `background: transparent`, so
     ?opacity=none changes nothing here today. It is wired up
     anyway: the flag should mean the same thing on both sources,
     and if a background is ever added to this page it should not
     quietly break GoLightStream again. */
  /* Flag set here rather than in the module — main.js is the
     only file whose URL carries a version, so an imported module
     can be served from cache. See the note in chat/main.js. */
  if (applyTransparency() === true) {
    window.gacCompositorMode = true;
  }

  /* ---------------------------------------------------------
     ⭐ ?celebrate=confetti | balloons — preview on demand.

     These effects only fire when somebody claims 1st or 2nd to
     the stream, which cannot be summoned and only happens once
     each per broadcast. Tuning them by waiting for a real claim
     would mean one look per stream.

     Opening the overlay with ?celebrate= runs the effect
     immediately, in the real overlay, at real scale — which is
     the only place the sizes and timings can honestly be judged.
     A canvas mocked up somewhere else would be a different
     canvas.

     Read from the query string and never from a message, so
     nothing on the wire can trigger it on a live overlay.
  --------------------------------------------------------- */
  const celebrate = new URLSearchParams(location.search).get("celebrate");

  if (celebrate === "confetti" || celebrate === "balloons") {
    import("/overlay/popups/modules/celebrations.js").then((m) => {
      const run = celebrate === "confetti" ? m.runConfetti : m.runBalloons;
      console.log(`[Popups] preview: ${celebrate}`);
      run();

      /* Loops while the tab is open, so a whole cycle can be
         watched more than once without reloading. */
      setInterval(run, 23000);
    });
  }

  /* ---------------------------------------------------------
     ⭐ MILESTONE PREVIEW — ?milestone=200&place=2nd

     Same rule as ?celebrate= above: query string only, never a
     socket message, so nothing on the wire can start a
     43-second takeover on a live overlay.

     ⚠️ FIRES ON CLICK, NOT ON LOAD, and that is the point.

     A browser blocks audio until the page has been interacted
     with, so firing this automatically would show the numerals
     in silence and look like the sound was broken — when the
     clip is the one thing hardest to verify any other way. One
     click gives the page activation and everything plays.

     OBS has no such restriction; this preview is for checking
     it in a normal browser tab.
  --------------------------------------------------------- */
  const milestoneParam = new URLSearchParams(location.search).get("milestone");

  if (milestoneParam) {
    import("/overlay/popups/modules/claimAlerts.js").then((m) => {
      const place =
        new URLSearchParams(location.search).get("place") === "2nd"
          ? "2nd"
          : "1st";

      const times = Number(milestoneParam) || 100;

      const fire = () => {
        console.log(`[Popups] preview: milestone ${times} ${place}`);
        m.previewMilestone(times, place);
      };

      /* Repeatable without reloading. */
      window.gacMilestone = (n = times, p = place) => m.previewMilestone(n, p);

      console.log(
        `[Popups] milestone preview armed — CLICK ANYWHERE to fire ` +
        `${times} ${place}. Re-run with gacMilestone(100,"1st").`
      );

      document.addEventListener("click", fire);
    });
  }

  /* ---------------------------------------------------------
     ⭐ Brave/iOS Fix — Delay WebSocket startup
     Prevents Brave stalls and iOS reload loops.
  --------------------------------------------------------- */
  setTimeout(() => {
    // ⭐ Initialize BOTH pipelines:
    // - DO WebSocket (existing)
    // - Velora Events API (new)
    setupPopupSocket();
  }, 120); // 100–150ms is the sweet spot for Brave/iOS
});
