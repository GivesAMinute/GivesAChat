// public/overlay/floaties/main.js

/* ---------------------------------------------------------
   ⭐ FLOATING EMOTES + PAID STICKERS — its own browser source.

   Why this page exists: the chat overlay is a full 1920x1080
   page, but the chat source is CROPPED in OBS down to the
   ~700px lane column so it can sit left or right. OBS crops
   the rendered output, so anything drawn outside that column
   never reaches the stream.

   So the full-frame effects get a source of their own: no
   crop, nothing else in it. Add it in OBS at 1920x1080,
   position 0,0, and leave it alone.

   ⚠️ DELIBERATELY ITS OWN SOCKET, not an import of
   modules/websocket.js. That module renders — chat rows,
   reward cards, alerts — into a container this page does not
   have. Reaching for it would drag the whole lane in behind
   it. The handful of lines below are all this page needs.
--------------------------------------------------------- */

/* ---------------------------------------------------------
   ⭐ THE ?v= ON THIS IMPORT IS LOAD-BEARING.

   An ES module's identity is its URL, so normally we never
   put a version on an import — two URLs would be two separate
   module instances holding separate state.

   floatingEmotes.js is the exception: this file is its ONLY
   importer, so there is no shared state to split. And without
   a version it was the cache hole that made the bot
   suppression look broken — main.js?v=11 came down fresh while
   OBS kept serving a floatingEmotes.js from before the
   suppression existed. Bump BOTH when this module changes.
--------------------------------------------------------- */
import { maybeFloatEmotes } from "/overlay/chat/modules/floatingEmotes.js?v=2";

const BUILD = "v128";

const WS_URL ="wss://givesachat-cloudflare.benonkoebsch.workers.dev/ws/chat";

/* Reconnect backoff, same shape as the chat overlay: a source
   left open for a twelve-hour stream will lose its socket at
   some point, and a dead one is silent rather than obviously
   broken. */
const MIN_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30000;
const HEARTBEAT_MS = 25000;

let socket = null;
let backoff = MIN_BACKOFF_MS;
let heartbeat = null;

function withKey(url) {
  /* Same key the source was opened with. The viewer key is
     enough — this page only ever reads. */
  const key = new URLSearchParams(location.search).get("key") || "";
  return key ? `${url}?key=${encodeURIComponent(key)}` : url;
}

/* ---------------------------------------------------------
   ⭐ PAID STICKERS — channel.sticker_placed

   A viewer spends Volts to place a sticker on the stream.
   Velora's payload says WHERE (x/y as percentages of the
   frame) and FOR HOW LONG — that is what was bought, so it is
   honoured rather than restyled.
--------------------------------------------------------- */
const STICKER_SIZES = { small: 120, medium: 200, large: 300 };

/* ---------------------------------------------------------
   ⭐ BOTS DO NOT FLY — CHECKED HERE AS WELL AS IN THE MODULE.

   The same check lives in floatingEmotes.js, which is where it
   belongs. It is repeated here because this file is the one
   that carries a version in its URL: if OBS ever serves a
   stale copy of the module again, a bot emote still cannot get
   through, because the message never reaches it.

   Keep the two lists in step. If you only update one, update
   this one — it wins.
--------------------------------------------------------- */
/* ⭐ Matched as a SUBSTRING of a stripped name, not as an exact
   value. An exact match on `username` was already in place and
   was visibly firing in the console while emotes kept floating
   — so the thing that floats arrives under some other spelling
   or in some other field. Rather than guess which, this
   flattens anything name-shaped in the payload, strips it to
   letters and digits, and looks for the fragment. */
const BOT_FRAGMENTS = ["capweinerscup"];

/* Every field a sender's name has ever turned up in across
   Velora, the Beam relay and the socket transform. Cheap to
   over-cover; expensive to miss one. */
const NAME_FIELDS = [
  "username", "displayName", "display_name", "name",
  "author", "sender", "nick", "user"
];

function namesIn(msg) {
  const out = [];
  if (!msg || typeof msg !== "object") return out;

  for (const field of NAME_FIELDS) {
    const v = msg[field];
    if (typeof v === "string") out.push(v);
    /* `user` and `author` are sometimes an object with the name
       inside it rather than the name itself. */
    else if (v && typeof v === "object") {
      for (const inner of NAME_FIELDS) {
        if (typeof v[inner] === "string") out.push(v[inner]);
      }
    }
  }
  return out;
}

function strip(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isBotSender(msg) {
  if (msg?.isBot === true) return true;
  if (msg?.bot === true) return true;

  for (const raw of namesIn(msg)) {
    const name = strip(raw);
    if (!name) continue;
    for (const frag of BOT_FRAGMENTS) {
      if (name.includes(frag)) return true;
    }
  }
  return false;
}

function emoteLayer() {
  const existing = document.getElementById("floating-emote-layer");
  if (existing) return existing;

  const el = document.createElement("div");
  el.id = "floating-emote-layer";
  document.body.appendChild(el);
  return el;
}

function showSticker(d) {
  if (!d?.assetUrl) return;

  const wrap = document.createElement("div");
  wrap.className = "velora-sticker";

  /* x/y describe the CENTRE of the sticker, so the element is
     pulled back by half its own size in CSS rather than hung
     from its corner. */
  wrap.style.left = `${Math.max(0, Math.min(100, d.x))}%`;
  wrap.style.top = `${Math.max(0, Math.min(100, d.y))}%`;

  const img = document.createElement("img");
  img.src = d.assetUrl;
  img.alt = d.name || "";
  img.style.width = `${STICKER_SIZES[d.size] || STICKER_SIZES.medium}px`;

  wrap.appendChild(img);
  emoteLayer().appendChild(wrap);

  /* The sticker's own sound, when the artwork does not carry
     its own audio — the worker decides that and sends null
     rather than making this page work it out. */
  if (d.soundUrl) {
    try {
      const audio = new Audio(d.soundUrl);
      audio.volume = 0.8;
      audio.play().catch(() => {});
    } catch { /* a silent sticker is still a sticker */ }
  }

  const seconds = Number(d.seconds) || 6;

  setTimeout(() => {
    wrap.classList.add("velora-sticker-out");
    setTimeout(() => wrap.remove(), 700);
  }, seconds * 1000);

  console.log(
    `[Floaties] sticker "${d.name}" from ${d.displayName} ` +
    `(${d.volts}V) at ${d.x}/${d.y} for ${seconds}s`
  );
}

function handle(payload) {
  if (payload?.type === "velora_sticker") {
    showSticker(payload.data);
    return;
  }

  if (payload?.type !== "chat") return;

  /* ⚠️ TWO PAYLOAD SHAPES, matching websocket.js.

     Velora and other flat payloads arrive as-is; Beam-relayed
     platforms nest everything under .data. Flattening the
     wrong one gives a message with no html at all, and the
     effect would never fire for half the platforms. */
  const msg =
    !payload.data || payload.platform === "velora"
      ? payload
      : { platform: payload.platform, ...payload.data };

  if (isBotSender(msg)) {
    console.log(
      `[Floaties ${BUILD}] bot — not floating (${namesIn(msg).join(" / ")})`
    );
    return;
  }

  /* ⭐ Name everything that gets through.

     The bot block has fired correctly in the console while
     emotes carried on floating, which means something is
     reaching this line that we have not identified. This logs
     the full identity of every message that passes, so the next
     stray float names its own sender instead of needing another
     round of guessing. Drop it once the cause is known. */
  console.log(
    `[Floaties ${BUILD}] passing to float:`,
    JSON.stringify({
      platform: msg?.platform,
      isBot: msg?.isBot,
      names: namesIn(msg)
    })
  );

  maybeFloatEmotes(msg);
}

/* ---------------------------------------------------------
   Socket
--------------------------------------------------------- */
function stopHeartbeat() {
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeat = setInterval(() => {
    try {
      if (socket?.readyState === WebSocket.OPEN) socket.send("ping");
    } catch { /* the close handler deals with it */ }
  }, HEARTBEAT_MS);
}

function connect() {
  /* ⚠️ Guard against a second socket.

     An earlier version of this file ended up calling connect()
     several times, which opened several sockets — every
     message then arrived more than once and each emote floated
     twice. One connection, always. */
  if (socket && socket.readyState <= WebSocket.OPEN) return;

  try {
    socket = new WebSocket(withKey(WS_URL));
  } catch (err) {
    console.warn("[Floaties] could not open socket:", err);
    return reconnect();
  }

  socket.addEventListener("open", () => {
    backoff = MIN_BACKOFF_MS;
    startHeartbeat();
    console.log("[Floaties] connected");
  });

  socket.addEventListener("message", (event) => {
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;   // heartbeats and anything not JSON
    }
    handle(payload);
  });

  socket.addEventListener("close", reconnect);
  socket.addEventListener("error", reconnect);
}

function reconnect() {
  stopHeartbeat();

  if (socket) {
    try { socket.close(); } catch {}
    socket = null;
  }

  setTimeout(connect, backoff);
  backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
}

/* A source that has been asleep comes back with a dead socket
   and no reason to notice — the same reconnect-on-wake the
   chat overlay needed after the iPad kept dropping out. */
for (const evt of ["online", "pageshow"]) {
  window.addEventListener(evt, () => {
    if (!socket || socket.readyState > WebSocket.OPEN) reconnect();
  });
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && (!socket || socket.readyState > WebSocket.OPEN)) {
    reconnect();
  }
});

/* ---------------------------------------------------------
   ⭐ WHAT THIS PAGE THINKS THE CANVAS IS.

   Emotes are placed as a percentage of the viewport, so if
   the browser source is not 1920x1080 they are spread
   perfectly across whatever box it actually is — and if that
   box is smaller and centred in the scene, they look stuck in
   the middle however good the spread is. That is exactly what
   happened with an 800x600 source scaled to fit.
--------------------------------------------------------- */
/* ⭐ Build stamp. If a source is misbehaving, this line says
   straight away whether it is running current code — which is
   the question that cost us three rounds on the bot emotes.
   Anything older than v127 does not print it at all. */
console.log(
  `[Floaties] build ${BUILD} — bot suppression active, ` +
  `module floatingEmotes.js?v=2`
);

console.log(
  `[Floaties] canvas is ${window.innerWidth} x ${window.innerHeight}` +
  (window.innerWidth === 1920 && window.innerHeight === 1080
    ? " ✓"
    : "  ⚠ NOT 1920x1080 — set the OBS source to 1920x1080 at position 0,0")
);

/* ?bounds=1 — draw the page's real edges. If the corners do
   not sit on the corners of your scene, the source is the
   problem and no amount of spreading will fix it. */
if (new URLSearchParams(location.search).get("bounds") === "1") {
  const box = document.createElement("div");
  box.id = "bounds-check";
  box.innerHTML =
    '<span class="bc tl"></span><span class="bc tr"></span>' +
    '<span class="bc bl"></span><span class="bc br"></span>' +
    `<span class="bc-label">${window.innerWidth} x ${window.innerHeight}</span>`;
  document.body.appendChild(box);
  console.log("[Floaties] bounds overlay on");
}

connect();

/* ---------------------------------------------------------
   Preview without waiting for chat:
     /overlay/floaties/?key=...&demo=1

   Query string only, so nothing on the wire can trigger it.
--------------------------------------------------------- */
if (new URLSearchParams(location.search).get("demo") === "1") {
  const DEMO = "https://cdn.7tv.app/emote/60aeab8df6a2c3b332d21139/4x.webp";

  const fire = () =>
    maybeFloatEmotes({
      username: "demo",
      html: `<img src="${DEMO}" alt="demo">`
    });

  console.log("[Floaties] demo mode — one emote every 4s");
  fire();
  setInterval(fire, 4000);
}
