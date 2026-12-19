// public/overlay/chat/renderers/rewardCardDesigns.js

/* ---------------------------------------------------------
   ⭐ RANDOM CARD DESIGNS FOR CHANNEL POINT REDEMPTIONS

   Velora lets a creator design one card per reward, and Benon
   uses the same design for all of his. A reward that had been
   set wrong turned out to look better than the house style,
   which raised the question: can the overlay vary them?

   It can, and entirely on our side. The design travels with
   the redemption as reward.cardDesign, and veloraRewardCard.js
   draws from that object — so swapping it for one of these
   before rendering changes nothing in Velora. The dashboard
   still shows his own design; only the overlay varies.

   ⚠️ THE SHAPE HERE IS NOT ARBITRARY. It is exactly what
   veloraRewardCard.js reads:

     background.colors[0..1] + background.angle -> the gradient
     border.color / border.width
     texture.enabled / opacity / blendMode
     textLine1.size   "lg" | "md" | "sm"   (not a px value)
     textLine1.color.value                 (an OBJECT, not a string)

   That colour nesting is easy to get wrong — a bare string is
   silently ignored and the text falls back, which looks like
   the design "didn't apply".

   ⚠️ COLOURS ARE APPROXIMATIONS of Velora's named styles, read
   off the thumbnails in their designer rather than from their
   source. They are meant to be recognisable, not identical.
   Every one is a line in this table; adjust freely.
--------------------------------------------------------- */

/* Light backgrounds need dark text. Getting this wrong is the
   one failure that makes a card unreadable rather than merely
   ugly, so the two are defined together per design. */
const DARK_TEXT = { value: "#1b1b24" };
const LIGHT_TEXT = { value: "#ffffff" };

export const CARD_DESIGNS = [
  {
    name: "Sunset Vibes",
    background: { type: "gradient", colors: ["#F9D423", "#FF4E50"], angle: 135 },
    border: { color: "#FFD36E" },
    textLine1: { size: "md", color: DARK_TEXT },
    textLine2: { size: "lg", color: DARK_TEXT }
  },
  {
    /* The one Benon liked by accident — #1a1a2e to #16213e at
       135 with a teal edge, taken from the "It's A Big
       Decision" card rather than guessed. */
    name: "Neon Night",
    background: { type: "gradient", colors: ["#1A1A2E", "#16213E"], angle: 135 },
    border: { color: "#2DD4BF" },
    textLine1: { size: "md", color: { value: "#A5B4FC" } },
    textLine2: { size: "lg", color: LIGHT_TEXT }
  },
  {
    name: "Ocean Breeze",
    background: { type: "gradient", colors: ["#5B6ABF", "#2B4EC8"], angle: 120 },
    border: { color: "#8FA2FF" },
    /* #CFE0FF measured 3.70 against the lighter end. */
    textLine1: { size: "md", color: { value: "#F2F6FF" } },
    textLine2: { size: "lg", color: LIGHT_TEXT }
  },
  {
    name: "Dark Magic",
    /* Pink end deepened from #BC4E9C, which left white at 4.46
       and the lilac line at 3.04. */
    background: { type: "gradient", colors: ["#6A11CB", "#8A3774"], angle: 135 },
    border: { color: "#E59BFF" },
    textLine1: { size: "md", color: { value: "#F7DBFF" } },
    textLine2: { size: "lg", color: LIGHT_TEXT }
  },
  {
    name: "Soft Pastel",
    background: { type: "gradient", colors: ["#FFEDE0", "#FFD9C7"], angle: 110 },
    border: { color: "#F3B9A0" },
    textLine1: { size: "md", color: DARK_TEXT },
    textLine2: { size: "lg", color: DARK_TEXT }
  },
  {
    name: "Retro Gaming",
    background: { type: "gradient", colors: ["#141414", "#2B2B2B"], angle: 135 },
    border: { color: "#39FF14" },
    textLine1: { size: "md", color: { value: "#39FF14" } },
    textLine2: { size: "lg", color: { value: "#B8FFA8" } }
  },
  {
    name: "Fire Ember",
    /* ⚠️ The obvious ember gradient cannot carry readable text.

       #F12711 -> #F5AF19 is mid-luminance all the way across:
       white measured 1.90 against the gold end and black only
       4.10 against the red. Darkening it to rescue white fell
       to 2.86 — there is no text colour that works on it.

       Lightened instead, so dark text has something to sit on.
       It reads as embers glowing rather than deep flame, which
       is the trade for being legible on a stream. */
    background: { type: "gradient", colors: ["#FF8A3D", "#FFD166"], angle: 120 },
    border: { color: "#C2410C" },
    textLine1: { size: "md", color: DARK_TEXT },
    textLine2: { size: "lg", color: DARK_TEXT }
  },
  {
    name: "Arctic Frost",
    background: { type: "gradient", colors: ["#E8F0FF", "#FFFFFF"], angle: 110 },
    border: { color: "#9FC3F0" },
    textLine1: { size: "md", color: DARK_TEXT },
    textLine2: { size: "lg", color: DARK_TEXT }
  }
];

/* ---------------------------------------------------------
   ⭐ NO IMMEDIATE REPEATS.

   True random draws repeats far more often than people expect
   — with eight designs there is a 1-in-8 chance each time, so
   over a stream the same card WILL appear twice in a row
   several times, and that reads as "the randomiser is
   broken" rather than as chance.

   Remembering the last two and drawing from the rest keeps it
   feeling varied while staying genuinely unpredictable.
--------------------------------------------------------- */
const AVOID_LAST = 2;
let recent = [];

export function pickCardDesign() {
  const available = CARD_DESIGNS.filter((d) => !recent.includes(d.name));

  /* Defensive: if the table is ever trimmed below AVOID_LAST + 1
     every design would be excluded and this would pick from an
     empty list. */
  const pool = available.length ? available : CARD_DESIGNS;

  const chosen = pool[Math.floor(Math.random() * pool.length)];

  recent.push(chosen.name);
  while (recent.length > AVOID_LAST) recent.shift();

  return chosen;
}

/* ---------------------------------------------------------
   Build a cardDesign the renderer will accept, keeping
   anything from Velora's original that we have no opinion
   about — the icon especially, which is per-reward artwork
   and nothing to do with the colour scheme.
--------------------------------------------------------- */
export function randomiseCardDesign(original = {}) {
  const design = pickCardDesign();

  return {
    ...original,

    background: design.background,

    /* ---------------------------------------------------------
       ⭐ BORDER WIDTH IS NEVER TOUCHED — it is not styling.

       rewardRenderer.js treats border.width === 2 as the flag
       for whether a reward also throws a popup image. It is
       data, carried on the design because Velora has nowhere
       else to put it.

       So only the COLOUR is randomised. An earlier version
       replaced the whole border object with a 2px one, which
       left the popup decision correct only because it was read
       before the swap — a fix one refactor away from breaking.
       Preserving the width means the design object itself
       stays truthful, and nothing downstream can be misled by
       reading it.
    --------------------------------------------------------- */
    border: {
      ...(original.border || {}),
      color: design.border.color
    },

    /* ---------------------------------------------------------
       ⭐ THE PULSING ICON IS ALWAYS KEPT.

       The artwork uploaded per reward is drawn from
       cardDesign.icon and pulses via .velora-icon-pulse. It is
       the reward's identity, not part of the colour scheme, so
       every variation keeps it.

       Carried explicitly rather than left to the spread above.
       It already survived, but only incidentally, and the same
       object feeds wrapper.dataset.rewardIcon, which the popup
       image reads — so losing it would silently cost both the
       pulse and the popup.
    --------------------------------------------------------- */
    icon: original.icon,

    /* Merged, not replaced: Velora's textLine carries content
       and font, and only the size and colour are ours. */
    textLine1: { ...(original.textLine1 || {}), ...design.textLine1 },
    textLine2: { ...(original.textLine2 || {}), ...design.textLine2 },

    /* Marks which one was used, so a design that looks wrong
       on stream can be identified from the console instead of
       guessed at from a screenshot. */
    _designName: design.name
  };
}
