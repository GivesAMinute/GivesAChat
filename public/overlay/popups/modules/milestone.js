// public/overlay/popups/modules/milestone.js

import sharedPopups from "/overlay/shared/_sharedPopups.js";

/* ---------------------------------------------------------
   ⭐ CENTURY CLAIMS — 100th, 200th, 300th 1st-or-2nd.

   An ordinary claim gets a card plus confetti or balloons.
   Every hundredth claim by the same viewer gets a takeover:
   the number thrown across the whole screen, its own piece of
   audio, and a bigger card with different wording.

   WHY THE DURATION IS NOT A CONSTANT. The two clips are
   nothing like each other — 43.2s for 1st, 15.9s for 2nd —
   and the brief was that the display lasts as long as the
   audio. Hard-coding either number would be wrong for the
   other and wrong again the moment a clip is re-cut, so the
   display is driven by the audio element itself and the
   constants below are only a fallback for when metadata never
   arrives.
--------------------------------------------------------- */

/* ---------------------------------------------------------
   ⭐ EXACTLY 100, ONCE EVER — not every hundredth.

   The brief began as "100, 200, 300 etc", and the code did
   that. But the audio Benon recorded SAYS "100 times", so at
   the 200th the clip would contradict the card announcing it.
   Confirmed with him on 10 Dec: the reward is for reaching
   100, and there is no 200.

   An equality check rather than a modulo, so this cannot
   quietly start firing again at 200 if someone later reaches
   for the old behaviour.
--------------------------------------------------------- */
const MILESTONE_AT = 100;

/* ---------------------------------------------------------
   ⭐ THE OVERLAY PUTS ITSELF TO SLEEP AFTER 15 SECONDS.

   sharedPopups.wake() sets #overlay-root to opacity 1 and
   schedules it back to 0 fifteen seconds later. That is right
   for an ordinary claim, whose card lives about ten.

   It is why the century celebration appeared to stop early.
   Nothing stopped: at 29 seconds in, the canvas still had
   5,500 lit pixels and all eighteen numerals were in the DOM —
   measured, not assumed — while the screen was blank, because
   the whole overlay had faded out at 15s and everything after
   that was drawn invisibly.

   Three rounds went into making the animation last longer when
   the animation was never the problem.

   So the takeover re-wakes the overlay on a timer well inside
   that window, for as long as it runs.
--------------------------------------------------------- */
const WAKE_EVERY_MS = 9000;

/* ---------------------------------------------------------
   ⭐ The numerals fade rather than vanish.

   They were removed from the DOM the instant the audio ended,
   which is as abrupt as it sounds — eighteen large glyphs
   disappearing between one frame and the next. Fading the
   layer lets them go together and matches the canvas, which
   fades over a similar window.
--------------------------------------------------------- */
const LAYER_FADE_MS = 1100;

const SOUNDS = {
  /* Under /sounds/ rather than /overlay/sounds/ deliberately:
     _headers marks /overlay/* no-cache so a source refresh
     always picks up code changes, and these are 1.4MB and
     0.5MB of audio that never change. Outside that prefix they
     cache properly instead of revalidating on every reload. */
  "1st": { url: "/sounds/milestone-1st.mp3", fallbackMs: 43500 },
  "2nd": { url: "/sounds/milestone-2nd.mp3", fallbackMs: 16200 }
};

/* An absolute ceiling, in case both `ended` and the metadata
   timer fail. A takeover stuck on screen would cover the
   stream until the overlay is reloaded, which is a far worse
   failure than one that ends early. */
const HARD_CAP_MS = 70000;

/* ---------------------------------------------------------
   ⭐ FIREWORK SOUNDS — 1st place only.

   The fireworks themselves already existed: runConfetti()
   launches rockets behind the confetti, so the 1st-place
   celebration always had them visually. What it never had was
   sound, which is why they read as silent decoration.

   ⚠️ THESE ARE BEDS, NOT ONE-SHOTS, and that decides the whole
   approach. The three recordings run 37.4s, 15.2s and 6.0s —
   they are continuous firework ambience, each already full of
   its own bangs. An earlier version fired a sound every one to
   two seconds, which is right for short one-shot samples and
   would turn these into overlapping mush.

   So the long one plays once underneath as a bed for almost
   the whole clip, and the two shorter ones are layered over it
   at a few points for lift. Spacing is set so no file ever
   overlaps ITSELF.

   ⚠️ THEY SIT UNDER THE MUSIC. The 1st-place clip is the main
   event; this is texture. Levels are deliberately low.
--------------------------------------------------------- */
const FIREWORK_BED = { url: "/sounds/fireworks-bed.mp3", volume: 0.30 };

/* at: ms into the clip. Each entry is spaced further apart
   than the file is long, so nothing doubles over itself. */
const FIREWORK_LAYERS = [
  { url: "/sounds/fireworks-whistle.mp3", at: 3200, volume: 0.34 },
  { url: "/sounds/fireworks-burst.mp3", at: 20500, volume: 0.42 },
  { url: "/sounds/fireworks-burst.mp3", at: 31000, volume: 0.38 }
];

function playFx(url, volume) {
  try {
    const fx = new Audio(url);

    /* ±15%, so a repeat of the same file is not identical. */
    fx.volume = Math.max(
      0,
      Math.min(1, volume * (0.85 + Math.random() * 0.3))
    );

    /* Silently ignored: a missing firework is missing texture,
       not a broken celebration, and the main clip already
       reports its own failures. */
    fx.play().catch(() => {});

    activeFx.push(fx);
  } catch { /* same reasoning */ }
}

function scheduleFireworks(totalMs) {
  /* The bed starts almost immediately — it is the ambience the
     rest sits inside, so a late start leaves the opening dry. */
  activeTimers.push(setTimeout(() => playFx(FIREWORK_BED.url, FIREWORK_BED.volume), 600));

  let scheduled = 1;

  for (const layer of FIREWORK_LAYERS) {
    /* Nothing is started so late it would be cut off mid-bang
       when the takeover tears down. */
    if (layer.at > totalMs - 3000) continue;

    activeTimers.push(
      setTimeout(() => playFx(layer.url, layer.volume), layer.at)
    );
    scheduled++;
  }

  console.log(`[Milestone] ${scheduled} firework layers scheduled`);
}

/* How many numerals get scattered. Enough to read as "all over
   the screen", few enough that the card stays legible through
   them. */
const NUMERAL_COUNT = 18;

let activeTimers = [];
let activeAudio = null;

/* Every firework sound currently playing. Tracked because the
   bed runs 37 seconds: if the takeover ends early — a second
   milestone, or the hard cap — an untracked bed would carry on
   banging over a silent stream. */
let activeFx = [];
let wakeTimer = null;

/* ---------------------------------------------------------
   ⭐ IS THIS A MILESTONE?

   Exact multiples only, and never zero. The count arrives as
   Velora's counts.lifetime, which is absent on some payloads
   and documented to mean 1 when missing — so a missing count
   must never be read as a milestone.
--------------------------------------------------------- */
export function isMilestone(times) {
  const n = Number(times);
  return Number.isFinite(n) && n === MILESTONE_AT;
}

function clearAll() {
  for (const t of activeTimers) clearTimeout(t);
  activeTimers = [];

  if (wakeTimer) {
    clearInterval(wakeTimer);
    wakeTimer = null;
  }
}

/* Keeps #overlay-root awake for the whole takeover. Each call
   resets the shared 15s sleep timer, so the interval only has
   to be comfortably shorter than that. */
function holdAwake() {
  if (wakeTimer) clearInterval(wakeTimer);

  try { sharedPopups.wake(); } catch { /* not fatal */ }

  wakeTimer = setInterval(() => {
    try { sharedPopups.wake(); } catch { /* not fatal */ }
  }, WAKE_EVERY_MS);
}

function hideMilestone({ immediate = false } = {}) {
  clearAll();

  const el = document.getElementById("milestone-layer");

  if (el) {
    if (immediate) {
      /* Only when a second milestone is replacing this one —
         two layers cross-fading would read as a glitch. */
      el.remove();
    } else {
      el.classList.add("milestone-out");

      /* NOT in activeTimers: clearAll() has already run, and a
         later hide must not cancel this removal and strand a
         faded-out layer in the DOM forever. */
      setTimeout(() => el.remove(), LAYER_FADE_MS + 120);
    }
  }

  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch { /* already gone */ }
    activeAudio = null;
  }

  /* ---------------------------------------------------------
     ⭐ Firework audio fades rather than stopping dead.

     The bed is 37 seconds of continuous ambience. If the
     takeover ends while it is still running — a short clip, a
     replacement, the hard cap — cutting it mid-bang is jarring
     in exactly the way the visuals were. Ramped down over
     ~600ms and then paused.

     Each ramp owns its own interval and clears it on the way
     out, so a stalled fade cannot leave a timer running.
  --------------------------------------------------------- */
  for (const fx of activeFx) {
    try {
      if (fx.paused || fx.volume <= 0.02) {
        fx.pause();
        continue;
      }

      const step = fx.volume / 10;
      const ramp = setInterval(() => {
        try {
          fx.volume = Math.max(0, fx.volume - step);
          if (fx.volume <= 0.02) {
            clearInterval(ramp);
            fx.pause();
            fx.currentTime = 0;
          }
        } catch {
          clearInterval(ramp);
        }
      }, 60);
    } catch { /* already gone */ }
  }
  activeFx = [];
}

/* ---------------------------------------------------------
   The scattered numerals.

   Positions are jittered rather than laid out on a grid: a
   grid reads as a UI, scatter reads as a celebration. Each
   gets its own delay, rotation and scale so they do not pulse
   in unison, which looks mechanical.
--------------------------------------------------------- */
function buildLayer(number, place) {
  const layer = document.createElement("div");
  layer.id = "milestone-layer";
  layer.className = `milestone-${place === "1st" ? "first" : "second"}`;

  for (let i = 0; i < NUMERAL_COUNT; i++) {
    const n = document.createElement("span");
    n.className = "milestone-numeral";
    n.textContent = `${number}!`;

    /* Kept inside 4–92% so nothing sits half off-screen, and
       away from dead centre so the card underneath stays
       readable. */
    const left = 4 + Math.random() * 88;
    const top = 4 + Math.random() * 86;

    n.style.left = `${left}%`;
    n.style.top = `${top}%`;
    n.style.fontSize = `${90 + Math.random() * 150}px`;
    n.style.setProperty("--rot", `${-28 + Math.random() * 56}deg`);
    n.style.animationDelay = `${Math.random() * 1.6}s`;
    n.style.animationDuration = `${2.4 + Math.random() * 1.8}s`;

    layer.appendChild(n);
  }

  return layer;
}

/* ---------------------------------------------------------
   Fire the takeover.

   Returns the sound url it used so the caller can suppress
   the ordinary claim sound — the two must never overlap.
--------------------------------------------------------- */
export function runMilestone(number, place) {
  // A second milestone mid-takeover replaces the first.
  hideMilestone({ immediate: true });

  const sound = SOUNDS[place] || SOUNDS["1st"];

  /* ---------------------------------------------------------
     ⚠️ INSIDE #overlay-root, NOT <body>. This is the whole
     reason the card kept ending up behind the numerals.

     scaleOverlay() sets transform: scale() on #overlay-root,
     and a transform CREATES A STACKING CONTEXT. Everything
     inside it — the celebration canvas at z-index 5, the card
     at 999998 — is sealed into that context, which itself sits
     at z-index auto (effectively 0) in the root context.

     So a layer appended to <body> paints above the ENTIRE
     overlay at any positive z-index, card included, and no
     number on either element can change that. Two attempts
     were spent raising the card and then lowering the layer;
     both were arguing inside the wrong context.

     Appended here, the layer competes with the canvas and the
     card on equal terms — and gets scaled with the stage for
     free, so it sizes against 1920x1080 rather than the
     viewport.
  --------------------------------------------------------- */
  const layer = buildLayer(number, place);
  const host = document.getElementById("overlay-root") || document.body;
  host.appendChild(layer);

  console.log(`[Milestone] ${number} ${place} — takeover started`);

  /* Before anything else: without this the whole overlay goes
     to opacity 0 at the 15-second mark. */
  holdAwake();

  /* ---------------------------------------------------------
     ⭐ THREE WAYS TO STOP, because one is not enough.

     `ended` is the accurate one and is what normally runs.
     But an audio element that fails to load never fires it,
     and this project has already been bitten by assuming an
     event always arrives — the TTS `onend` that silently never
     fired and left speech stuck forever.

     So: `ended` first, a timer from the real duration second,
     and a hard cap third.
  --------------------------------------------------------- */
  let audio = null;

  try {
    audio = new Audio(sound.url);
    audio.volume = 1.0;
    activeAudio = audio;

    audio.addEventListener("ended", () => {
      console.log("[Milestone] audio ended — hiding");
      hideMilestone();
    });

    audio.addEventListener("error", () => {
      console.warn(
        "[Milestone] audio failed to load:", sound.url,
        "code", audio.error?.code, "— display falls back to a timer"
      );
    });

    /* The real length, once the browser knows it. */
    audio.addEventListener("loadedmetadata", () => {
      const ms = Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration * 1000
        : sound.fallbackMs;

      console.log(`[Milestone] audio is ${(ms / 1000).toFixed(1)}s`);

      /* +400ms so the numerals do not vanish on the last beat. */
      activeTimers.push(setTimeout(hideMilestone, ms + 400));

      /* ⭐ Scheduled from the REAL length, which is why it
         happens here and not at call time: the two clips are
         43s and 16s, so a fixed schedule would either run dry
         through most of the first or overrun the second. */
      if (place === "1st") scheduleFireworks(ms);
    });

    audio.play().catch((err) => {
      console.warn(
        "[Milestone] play() refused:", err?.name || err,
        "— likely autoplay policy; OBS normally allows it"
      );
    });
  } catch (err) {
    console.warn("[Milestone] audio threw:", err);
  }

  /* Fallback if loadedmetadata never fires at all. */
  activeTimers.push(setTimeout(() => {
    if (document.getElementById("milestone-layer")) {
      console.warn("[Milestone] no metadata — hiding on fallback timer");
      hideMilestone();
    }
  }, sound.fallbackMs + 1200));

  // Last resort.
  activeTimers.push(setTimeout(hideMilestone, HARD_CAP_MS));

  return sound;
}

export { hideMilestone };
