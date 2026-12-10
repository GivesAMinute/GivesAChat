// public/overlay/popups/modules/milestone.js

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

const MILESTONE_EVERY = 100;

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

/* How many numerals get scattered. Enough to read as "all over
   the screen", few enough that the card stays legible through
   them. */
const NUMERAL_COUNT = 18;

let activeTimers = [];
let activeAudio = null;

/* ---------------------------------------------------------
   ⭐ IS THIS A MILESTONE?

   Exact multiples only, and never zero. The count arrives as
   Velora's counts.lifetime, which is absent on some payloads
   and documented to mean 1 when missing — so a missing count
   must never be read as a milestone.
--------------------------------------------------------- */
export function isMilestone(times) {
  const n = Number(times);
  return Number.isFinite(n) && n >= MILESTONE_EVERY && n % MILESTONE_EVERY === 0;
}

function clearAll() {
  for (const t of activeTimers) clearTimeout(t);
  activeTimers = [];
}

function hideMilestone() {
  clearAll();

  const el = document.getElementById("milestone-layer");
  if (el) el.remove();

  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch { /* already gone */ }
    activeAudio = null;
  }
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
  hideMilestone();

  const sound = SOUNDS[place] || SOUNDS["1st"];

  const layer = buildLayer(number, place);
  document.body.appendChild(layer);

  console.log(`[Milestone] ${number} ${place} — takeover started`);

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
