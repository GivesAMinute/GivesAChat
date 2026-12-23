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

/* ---------------------------------------------------------
   ⭐ THESE TWO HAVE TO MOVE TOGETHER.

   MAX_PER_MESSAGE is what Benon asked to raise — ten emotes
   from one message. But the total cap is what decides how
   many are actually ON SCREEN: leave it at six and a
   ten-emote message spawns ten, immediately evicts four, and
   the request quietly does nothing.

   So the ceiling goes up with it. Twelve rather than exactly
   ten, so a second message arriving while the first is still
   drifting can add a couple without instantly cannibalising
   it — at ten they would trade one-for-one.
--------------------------------------------------------- */
const MAX_FLOATING = 12;

const LIFETIME_MS = 30000;

/* A single message can now fill the screen on its own, which
   is the point — someone spamming ten emotes in one line gets
   ten floating. See the note above on why the ceiling moved
   with it. */
const MAX_PER_MESSAGE = 10;

const SIZE_PX = 90;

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

  const startX = rand(X_MIN, X_MAX);
  const startY = rand(Y_MIN, Y_MAX);
  const endX = rand(X_MIN, X_MAX);
  const endY = rand(Y_MIN, Y_MAX);

  wrap.style.left = `${startX}%`;
  wrap.style.top = `${startY}%`;

  wrap.style.setProperty("--dx", `${(endX - startX).toFixed(2)}vw`);
  wrap.style.setProperty("--dy", `${(endY - startY).toFixed(2)}vh`);
  wrap.style.setProperty("--dur", `${LIFETIME_MS}ms`);

  const img = document.createElement("img");
  img.className = "float-emote-img";
  img.src = url;
  img.alt = "";
  img.style.width = `${SIZE_PX}px`;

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
