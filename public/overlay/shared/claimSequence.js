// public/overlay/shared/claimSequence.js

/* ---------------------------------------------------------
   ⭐ ONE CLAIM AT A TIME, ACROSS TWO BROWSER SOURCES.

   1st and 2nd to the stream are usually claimed within
   seconds of each other, and each claim owns the screen
   twice: the card with its sound and confetti, then the
   leaderboard chart five seconds later. Fired on arrival,
   the second claim's card lands on top of the first one's
   chart and both are unreadable.

   ⚠️ THE OBVIOUS FIX DOES NOT WORK HERE: have the worker
   stamp each claim with a start time. The two surfaces do
   not share a source. The popups card comes from Velora's
   own Socket.IO feed (channel_point_redeem, straight to the
   browser), while the chart comes from our worker's
   broadcast. The worker never sees the event the card is
   built from, so it cannot schedule it.

   So the schedule is a RULE rather than a message: both
   pages run the same arithmetic over the same constants in
   the same order, and arrive at the same answer without
   talking to each other. That works because both see every
   claim, in the order Velora emitted them.

   The cost of this approach is honest: the two pages agree
   only as long as they agree on these numbers. Change a
   duration here and every surface shifts together — change
   one in a page and they silently drift apart. That is why
   these live in one file that both import rather than as
   constants either page owns.
--------------------------------------------------------- */

/* How long the claim card and its celebration hold the
   screen. Matches EFFECT_DURATION_MS in claimAlerts.js. */
export const CARD_MS = 22000;

/* The chart follows the card rather than sharing the screen
   with it — see the note in leaderboard/main.js. */
export const CHART_GAP_MS = 5000;

/* VISIBLE_MS in leaderboard/main.js. */
export const CHART_MS = 20000;

/* The century takeover runs for as long as its audio does,
   and the chart waits for the whole thing. Keyed to the same
   numbers milestone.js uses; if those change, these move. */
export const MILESTONE_1ST_MS = 46000;
export const MILESTONE_2ND_MS = 19000;

/* A breath between one claim finishing and the next starting,
   so they read as two events rather than one continuous
   stream of motion. */
export const BUFFER_MS = 1500;

/* The 100th claim is the only milestone — equality, not a
   multiple. Must match MILESTONE_AT in milestone.js. */
const MILESTONE_AT = 100;

/* ---------------------------------------------------------
   How long one claim occupies the screen, start to finish.
--------------------------------------------------------- */
export function claimStage(place, times) {
  const milestone = Number(times) === MILESTONE_AT;

  const cardMs = milestone
    ? (place === "1st" ? MILESTONE_1ST_MS : MILESTONE_2ND_MS)
    : CARD_MS;

  /* On a milestone the chart waits out the whole takeover
     instead of cutting in five seconds into it. */
  const chartStartMs = milestone ? cardMs : CHART_GAP_MS;

  /* The slot ends when the LAST of the two finishes. Taking
     the card's own duration would end the slot while the
     chart was still on screen. */
  const totalMs = Math.max(cardMs, chartStartMs + CHART_MS) + BUFFER_MS;

  return { milestone, cardMs, chartStartMs, totalMs };
}

/* ---------------------------------------------------------
   ⭐ A QUEUE THAT HANDS OUT DELAYS, NOT TURNS.

   Each page keeps one of these. Calling reserve() for a
   claim returns how long THAT page should wait before its
   card and before its chart — measured from now, so no clock
   anywhere needs to agree with any other.

   Delays rather than timestamps on purpose: the page's clock
   and the worker's can differ by seconds, and an absolute
   time from elsewhere would be wrong in a way nothing would
   notice until two cards collided again.

   reserve() must be called ONCE per claim, in arrival order.
   Call it as the event arrives, not when the card renders —
   the point is to reserve the slot before anything is drawn.
--------------------------------------------------------- */
export function createClaimSequencer(label = "Claim") {
  let freeAt = 0;

  return function reserve(place, times) {
    const now = Date.now();
    const { chartStartMs, totalMs, milestone } = claimStage(place, times);

    /* Now if the screen is free; otherwise the moment the
       claim in front of it finishes. */
    const startAt = Math.max(now, freeAt);
    freeAt = startAt + totalMs;

    const cardDelayMs = startAt - now;

    if (cardDelayMs > 0) {
      console.log(
        `[${label}] ${place} queued behind the previous claim — ` +
        `starting in ${(cardDelayMs / 1000).toFixed(1)}s`
      );
    }

    return {
      cardDelayMs,
      chartDelayMs: cardDelayMs + chartStartMs,
      milestone
    };
  };
}
