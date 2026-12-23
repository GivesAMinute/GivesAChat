// public/overlay/chat/modules/floatingEmotes.js

/* ---------------------------------------------------------
   ⭐ EMOTES THAT BREAK OUT OF THE LANE

   When someone posts an emote or sticker ON ITS OWN — no text
   around it — a copy escapes the chat column and drifts across
   the full stream canvas for half a minute, pulsing and
   turning as it goes.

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

/* Six at a time was chosen over a dozen: enough to read as a
   swarm when chat reacts together, sparse enough that a face
   and the sub goal bar stay visible. */
const MAX_FLOATING = 6;

const LIFETIME_MS = 30000;

/* One message holding five emotes should not spend the whole
   budget by itself. */
const MAX_PER_MESSAGE = 3;

const SIZE_PX = 120;

/* Kept under the chat wrapper's 99999 on purpose. These drift
   across the whole frame, and chat that cannot be read because
   an emote is sitting on it is a worse trade than an emote
   passing behind the lane. Everything else in the source is
   transparent, so in practice they float over the video. */
const LAYER_Z = 99998;

let layer = null;
const live = [];   // oldest first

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
   An emote-only message, by the same test the TTS already
   uses: no text content, at least one image. Keeping the two
   definitions identical matters — if they drifted, a message
   could float without being spoken as an emote, or the other
   way round.
--------------------------------------------------------- */
export function emoteUrlsFromHtml(html) {
  if (!html || typeof html !== "string") return [];

  const div = document.createElement("div");
  div.innerHTML = html;

  if (div.textContent.trim().length > 0) return [];

  return [...div.querySelectorAll("img")]
    .map((img) => img.getAttribute("src"))
    /* Only real remote artwork. A data: URI or a relative path
       would still render, but these are third-party strings
       going straight into a src and the rest of this project
       checks them rather than trusting them. */
    .filter((src) => typeof src === "string" && /^https:\/\//i.test(src))
    .slice(0, MAX_PER_MESSAGE);
}

function removeOldest() {
  const el = live.shift();
  if (!el) return;

  /* Faded rather than yanked — an emote vanishing mid-screen
     because a seventh arrived looks like a glitch. */
  el.classList.add("float-emote-out");
  setTimeout(() => el.remove(), 600);
}

function spawnOne(url) {
  const host = ensureLayer();

  while (live.length >= MAX_FLOATING) removeOldest();

  const wrap = document.createElement("div");
  wrap.className = "float-emote";

  /* ⭐ Start somewhere in the open, then drift.

     Inset from the edges so nothing spawns half off-frame.

     Deliberately NOT biased away from one side: the chat lane
     moves between the left and the right of the canvas
     depending on the scene, so a clearance carved out of one
     side would be wrong half the time. Spread evenly instead
     and let the lane sit on top of whatever passes behind it.

     Kept out of the lower band, which is where the lane is in
     either position. */
  const startX = rand(8, 92);
  const startY = rand(6, 62);

  wrap.style.left = `${startX}%`;
  wrap.style.top = `${startY}%`;

  /* Travel far enough to read as movement across 30s without
     leaving the frame. */
  wrap.style.setProperty("--dx", `${rand(-420, 420)}px`);
  wrap.style.setProperty("--dy", `${rand(-260, 260)}px`);
  wrap.style.setProperty("--dur", `${LIFETIME_MS}ms`);

  const img = document.createElement("img");
  img.className = "float-emote-img";
  img.src = url;
  img.alt = "";
  img.style.width = `${SIZE_PX}px`;

  /* Each turns and breathes at its own rate, so a group that
     arrives together does not pulse in lockstep. */
  img.style.setProperty("--rot", `${rand(8, 26)}deg`);
  img.style.setProperty("--pulse", `${rand(1.4, 2.6)}s`);

  /* A broken image would otherwise float as an empty box for
     the full thirty seconds. */
  img.addEventListener("error", () => {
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
 * Called for every chat message. Does nothing unless the
 * message is emotes and nothing else.
 */
export function maybeFloatEmotes(payload) {
  try {
    const urls = emoteUrlsFromHtml(payload?.html);
    if (!urls.length) return;

    for (const url of urls) spawnOne(url);

    console.log(
      `[Overlay] floating ${urls.length} emote(s) from ${payload?.username}`
    );
  } catch (err) {
    /* Decoration must never take the message down with it. */
    console.warn("[Overlay] floating emote failed:", err);
  }
}
