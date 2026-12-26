// public/overlay/chat/modules/badgeCycle.js

/* ---------------------------------------------------------
   ⭐ THE FIRST BADGE SLOT ROTATES.

   Velora's own chat does this: a viewer with several badges
   shows them all, and the one in first position cycles
   through the set so each gets its turn. It surfaces badges
   that would otherwise just sit there, and costs no width.

   ⚠️ HOVER WAS THE OTHER HALF OF THE REQUEST AND IS NOT HERE.

   Velora also shows a tooltip on hover. A browser source has
   no cursor, so a tooltip can never fire on the broadcast —
   it would only ever be visible to Benon on bjwok.com/chat/.
   The cycle needs no interaction, so it works everywhere:
   OBS, the iPad and the desktop view alike.

   ⚠️ ONE TIMER FOR THE WHOLE PAGE, not one per message.

   A chat overlay left open for a twelve-hour stream renders
   thousands of messages. An interval per message would mean
   thousands of live timers, each holding a reference to a
   DOM node that was removed from the lane minutes ago — a
   leak that grows all stream and only shows up as the
   overlay slowly getting heavier.

   Instead a single ticker walks whatever is currently in the
   DOM. Messages that have scrolled away are simply not found,
   so cleanup is automatic and there is nothing to unregister.
--------------------------------------------------------- */

const CYCLE_MS = 3000;

/* Every badge image, across platforms. Their classes differ
   —.velora-badge, .blaze-badge, .beam-badge, .youtube-badge,
   .odysee-badge — so this matches the shared part rather
   than listing them and going stale when the next platform
   is added. */
const BADGE_SELECTOR = 'img[class*="badge"]';

let ticking = false;

function cycleOne(slot) {
  let frames;

  try {
    frames = JSON.parse(slot.dataset.cycleFrames || "[]");
  } catch {
    return;
  }

  if (!Array.isArray(frames) || frames.length < 2) return;

  const next = ((Number(slot.dataset.cycleIndex) || 0) + 1) % frames.length;
  const frame = frames[next];
  if (!frame?.src) return;

  slot.dataset.cycleIndex = String(next);
  slot.src = frame.src;

  /* Kept in step with the picture so the desktop view's
     tooltip and alt text describe what is actually showing. */
  if (frame.label) {
    slot.alt = frame.label;
    slot.title = frame.label;
  }
}

function tick() {
  for (const slot of document.querySelectorAll("[data-cycle-frames]")) {
    cycleOne(slot);
  }
}

/**
 * Called once from main.js. Starts the single page-wide timer.
 */
export function setupBadgeCycle() {
  if (ticking) return;
  ticking = true;
  setInterval(tick, CYCLE_MS);
}

/**
 * Called for each rendered message. Marks the first badge as
 * the rotating slot and records the full set on it.
 *
 * Does nothing for a viewer with one badge or none — a single
 * badge quietly swapping with itself would be motion for no
 * reason.
 */
export function prepareBadgeCycle(wrapper) {
  if (!wrapper) return;

  const badges = [...wrapper.querySelectorAll(BADGE_SELECTOR)];
  if (badges.length < 2) return;

  const frames = badges.map((b) => ({
    src: b.getAttribute("src"),
    label: b.getAttribute("title") || b.getAttribute("alt") || ""
  })).filter((f) => f.src);

  if (frames.length < 2) return;

  const slot = badges[0];

  /* The first slot starts on its own badge, so nothing visibly
     jumps when the message appears — the change happens on the
     first tick, a beat later. */
  slot.dataset.cycleFrames = JSON.stringify(frames);
  slot.dataset.cycleIndex = "0";
}
