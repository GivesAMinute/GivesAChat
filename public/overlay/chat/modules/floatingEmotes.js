// public/overlay/chat/modules/floatingEmotes.js

/* ---------------------------------------------------------
   ⭐ EMOTES THAT BREAK OUT OF THE LANE

   When someone posts an emote or sticker — on its own OR
   inside a sentence — a copy escapes the chat column and
   drifts across the full stream canvas for half a minute,
   pulsing and turning as it goes.

   The lane keeps the message whole: nothing is removed from
   it, and the float is a separate copy in a separate browser
   source.

   ⭐ NO SECOND BROWSER SOURCE IS NEEDED, which is the first
   thing you would reach for. The chat overlay is already the
   whole 1920x1080 frame: #chat-fixed-wrapper is a 700px
   column anchored bottom-left inside it, and the rest of the
   canvas is empty and transparent. So this draws into the
   source that already exists and already has the emote data.

   ⚠️ APPENDED TO <body>, NOT to #overlay-root.

   #overlay-root is transformed by scaleOverlay(), and a
   transform creates a stacking context that its children
   cannot escape — the trap that put the milestone numerals in
   front of their own card for three rounds. Body level, fixed
   positioning, so the layer is the viewport whatever size OBS
   gives the source.
--------------------------------------------------------- */

/* ---------------------------------------------------------
   ⭐ NO PRACTICAL LIMIT — this is a runaway guard, not a cap.

   The cap was 12, and when several people reacted at once the
   later emotes silently evicted the earlier ones: a burst of
   twenty showed as twelve and the rest just vanished.

   80 is high enough never to be reached by chat and low
   enough that a loop or a flood cannot put thousands of
   animated images on the compositor and take OBS down with
   it. If it is ever hit, something is wrong rather than
   popular.
--------------------------------------------------------- */
/* ---------------------------------------------------------
   ⭐ KNOWN BOTS, BY NAME — the backstop.

   isBot is the right answer and is checked first. But it only
   exists if the platform tells us, and when the flag alone
   was relied on the Cap Game bot kept floating: its messages
   were arriving by a path that carried no flag at all.

   A name list is cruder and will not survive a rename, but it
   is the only thing that works when the payload says nothing.
   Add names here; matched case-insensitively.
--------------------------------------------------------- */
const KNOWN_BOTS = new Set(["capweinerscupgame"]);

function isBotSender(payload) {
  if (payload?.isBot === true) return true;

  const name = String(payload?.username || "").trim().toLowerCase();
  return name !== "" && KNOWN_BOTS.has(name);
}

const MAX_FLOATING = 80;

const LIFETIME_MS = 30000;

/* A single message floats everything it contains. Velora caps
   how many emotes fit in one message long before this
   matters. */
const MAX_PER_MESSAGE = 25;

/* 90 → 104 → 114: +15% then another +10%, Jan 2027. One
   constant drives both the image width and the font size used
   for Unicode emoji, so the two stay the same size as each
   other. */
const SIZE_PX = 114;

/* Kept under the chat wrapper's 99999 on purpose. These drift
   across the whole frame, and chat that cannot be read because
   an emote is sitting on it is a worse trade than an emote
   passing behind the lane. Everything else in the source is
   transparent, so in practice they float over the video. */
const LAYER_Z = 99998;

let layer = null;
const live = [];   // oldest first

/* ---------------------------------------------------------
   ⭐ A SHUFFLED GRID, NOT RANDOM COORDINATES.

   Each emote used to take an independent uniform random
   position, which sounds evenly spread and is not: random
   points clump. Post five at once and three land in the same
   corner while half the frame stays empty — exactly what
   Benon saw.

   Instead the canvas is divided into cells, the cells are
   shuffled, and each emote takes the next one and jitters
   inside it. Consecutive spawns therefore cannot share a cell
   until every other cell has been used, which spreads them
   left, right, up and down by construction rather than by
   luck. The jitter keeps it from looking like a grid.

   15 cells across 5 x 3 — more columns than rows because the
   frame is wider than it is tall.
--------------------------------------------------------- */
const GRID_COLS = 5;
const GRID_ROWS = 3;

let cellBag = [];

function nextCell() {
  if (!cellBag.length) {
    for (let c = 0; c < GRID_COLS; c++) {
      for (let r = 0; r < GRID_ROWS; r++) cellBag.push([c, r]);
    }

    // Fisher-Yates, so the refilled bag is in a new order.
    for (let i = cellBag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cellBag[i], cellBag[j]] = [cellBag[j], cellBag[i]];
    }
  }

  return cellBag.pop();
}

function ensureLayer() {
  if (layer && layer.isConnected) return layer;

  layer = document.createElement("div");
  layer.id = "floating-emote-layer";
  document.body.appendChild(layer);

  return layer;
}

function rand(min, max) {
  return min + Math.random() * (max - min);
}

/* ---------------------------------------------------------
   ⭐ EVERY EMOTE, not just emote-only messages.

   This started as "the message is nothing but emotes", on the
   reasoning that a bare emote is the reaction gesture and
   emotes inside sentences are just punctuation. Benon wants
   both: an emote typed mid-sentence should fly too.

   ⚠️ THE CHAT LANE IS UNTOUCHED BY THIS. Nothing is removed
   from the message — the lane still renders the full text
   with its emotes inline, exactly as before. The float is an
   extra copy drawn in a different browser source, so "take
   the emote out" costs the lane nothing.

   The images are found by parsing the already-rendered html,
   so whatever the lane shows as an emote is what flies: any
   platform, including the Razo codes substituted upstream.
--------------------------------------------------------- */
/* ---------------------------------------------------------
   ⭐ UNICODE EMOJI COUNT TOO, and they are not images.

   YouTube's picker shows two different things that look
   identical in its UI:

     custom emoji   <img src="https://yt3.ggpht.com/...">
                    real artwork, arrives as an <img>

     standard emoji <img src="https://fonts.gstatic.com/
                      .../1f607/72.png" alt="😇">
                    ONLY an image inside YouTube's picker.
                    Posted in chat it is the character 😇.

   That is why the top row of the picker floated and nothing
   below it did: everything under PEOPLE, NATURE, FOOD and the
   rest is plain Unicode, so there was no <img> to collect.

   Matching sequences, not single code points: a flag is two
   regional indicators, and a family or a profession is
   several emoji joined by zero-width joiners. Splitting those
   would float three half-emoji instead of one.
--------------------------------------------------------- */
const EMOJI_SEQUENCE =
  /\p{RI}\p{RI}|\p{Extended_Pictographic}(\uFE0F|\p{Emoji_Modifier})?(\u200D\p{Extended_Pictographic}(\uFE0F|\p{Emoji_Modifier})?)*/gu;

export function emoteItemsFromHtml(html) {
  if (!html || typeof html !== "string") return [];

  const div = document.createElement("div");
  div.innerHTML = html;

  const items = [];

  for (const img of div.querySelectorAll("img")) {
    const src = img.getAttribute("src");

    /* Only real remote artwork. A data: URI or a relative path
       would still render, but these are third-party strings
       going straight into a src and the rest of this project
       checks them rather than trusting them. */
    if (typeof src === "string" && /^https:\/\//i.test(src)) {
      items.push({ kind: "img", src });
    }
  }

  /* textContent, so emoji inside the text are found but the
     alt text of the images above is not counted twice. */
  const text = div.textContent || "";

  for (const match of text.matchAll(EMOJI_SEQUENCE)) {
    const char = match[0];
    if (char) items.push({ kind: "char", char });
  }

  return items.slice(0, MAX_PER_MESSAGE);
}

function removeOldest() {
  const el = live.shift();
  if (!el) return;

  /* Faded rather than yanked — an emote vanishing mid-screen
     because a seventh arrived looks like a glitch. */
  el.classList.add("float-emote-out");
  setTimeout(() => el.remove(), 600);
}

function spawnOne(item) {
  const host = ensureLayer();

  while (live.length >= MAX_FLOATING) removeOldest();

  const wrap = document.createElement("div");
  wrap.className = "float-emote";

  /* ---------------------------------------------------------
     ⭐ THE WHOLE FRAME, AND GUARANTEED TO STAY IN IT.

     Both ends of the journey are picked as positions, and the
     drift is the difference between them — rather than a
     random push from a random start, which is what the first
     version did. That could begin near an edge and shove the
     emote straight out of frame, so it had to be kept to the
     middle band and never used the lower third of the canvas.

     Expressed in vw/vh so the travel is in the same units as
     the layer, which is fixed to the viewport. A pixel offset
     would not survive a source rendered at another size.

     Deliberately NOT biased away from one side: the lane moves
     between left and right depending on the scene, so a
     clearance carved out of either would be wrong half the
     time. Spread everywhere and let the lane sit on top of
     whatever passes behind it.
  --------------------------------------------------------- */
  const X_MIN = 4, X_MAX = 90;   // % — right edge leaves room for the emote
  const Y_MIN = 4, Y_MAX = 86;

  /* Start from the next cell in the shuffled bag, jittered
     inside it so the grid never shows. */
  const [col, row] = nextCell();

  const cellW = (X_MAX - X_MIN) / GRID_COLS;
  const cellH = (Y_MAX - Y_MIN) / GRID_ROWS;

  /* 0.15-0.85 of the cell: away from the edges, so two emotes
     in neighbouring cells cannot end up touching. */
  const startX = X_MIN + cellW * (col + rand(0.15, 0.85));
  const startY = Y_MIN + cellH * (row + rand(0.15, 0.85));

  /* The destination stays a free draw. Spreading the STARTS is
     what stops the clumping; forcing the ends onto the grid
     too would make every path look parallel. */
  const endX = rand(X_MIN, X_MAX);
  const endY = rand(Y_MIN, Y_MAX);

  wrap.style.left = `${startX}%`;
  wrap.style.top = `${startY}%`;

  wrap.style.setProperty("--dx", `${(endX - startX).toFixed(2)}vw`);
  wrap.style.setProperty("--dy", `${(endY - startY).toFixed(2)}vh`);
  wrap.style.setProperty("--dur", `${LIFETIME_MS}ms`);

  /* An image or a glyph — both get the same pulse, rotation
     and drift, so the rest of this function does not care
     which it is. A character is sized by font-size rather
     than width, which is the only real difference. */
  let img;

  if (item.kind === "char") {
    img = document.createElement("span");
    img.className = "float-emote-img float-emote-char";
    img.textContent = item.char;
    img.style.fontSize = `${SIZE_PX}px`;
  } else {
    img = document.createElement("img");
    img.className = "float-emote-img";
    img.src = item.src;
    img.alt = "";
    img.style.width = `${SIZE_PX}px`;
  }

  /* Each turns and breathes at its own rate, so a group that
     arrives together does not move in lockstep.

     The rock left-to-right was 1.4-2.6s and read as sluggish
     against a 30s drift; 0.7-1.3s gives it some life without
     becoming a vibration. A wider swing goes with the faster
     rate, since a quick rock through a small angle just looks
     like jitter. */
  img.style.setProperty("--rot", `${rand(12, 30)}deg`);
  img.style.setProperty("--pulse", `${rand(0.7, 1.3)}s`);

  /* A broken image would otherwise float as an empty box for
     the full thirty seconds. Characters cannot fail to load. */
  if (item.kind !== "char") img.addEventListener("error", () => {
    const i = live.indexOf(wrap);
    if (i !== -1) live.splice(i, 1);
    wrap.remove();
  });

  wrap.appendChild(img);
  host.appendChild(wrap);
  live.push(wrap);

  /* The drift animation ends by itself; this is the cleanup.
     Slightly over the lifetime so removal lands after the
     fade rather than cutting it. */
  setTimeout(() => {
    const i = live.indexOf(wrap);
    if (i !== -1) live.splice(i, 1);
    wrap.remove();
  }, LIFETIME_MS + 400);
}

/**
 * Called for every chat message. Floats any emote images it
 * contains; does nothing for a message with none.
 */
export function maybeFloatEmotes(payload) {
  try {
    /* ---------------------------------------------------------
       ⭐ BOTS DO NOT FLY.

       CapWeinersCupGame answers !mods, !uptime and the rest
       several times a stream, and those replies carry emotes.
       Floating them turns automated output into a screen-wide
       celebration, which devalues the thing the effect is for:
       a person reacting.

       The message still renders in the lane exactly as before
       — only the float is skipped.

       isBot is set by veloraSocketTransform, which is the
       reason bot messages reach us at all (Velora's webhook
       omits them entirely — see veloraChatRoom.js). Other
       platforms do not flag bots to us, so this covers the
       Velora bot and anything else Velora marks; a bot
       relayed through Beam would still float, and there is
       nothing in that payload to tell us otherwise.
    --------------------------------------------------------- */
    if (isBotSender(payload)) {
      console.log(`[Overlay] bot message — not floating (${payload?.username})`);
      return;
    }

    const items = emoteItemsFromHtml(payload?.html);
    if (!items.length) return;

    for (const item of items) spawnOne(item);

    const imgs = items.filter((i) => i.kind === "img").length;
    const chars = items.length - imgs;

    console.log(
      `[Overlay] floating ${items.length} from ${payload?.username}` +
      ` (${imgs} emote, ${chars} emoji)`
    );
  } catch (err) {
    /* Decoration must never take the message down with it. */
    console.warn("[Overlay] floating emote failed:", err);
  }
}
