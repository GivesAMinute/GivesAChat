// public/overlay/floaties/main.js

/* ---------------------------------------------------------
   ⭐ FLOATING EMOTES — its own browser source.

   Why this page exists at all: the chat overlay is a full
   1920x1080 page, but Benon CROPS that source in OBS down to
   the ~700px lane column so he can park it left or right. OBS
   crops the rendered output, so anything this effect drew
   outside that column would be cut away and never reach the
   stream.

   The first version hooked into the chat renderer on the
   assumption the source was uncropped. It would have worked
   on a desk and failed silently on air.

   So the effect gets a source of its own: full canvas, no
   crop, nothing else in it. Add it in OBS at 1920x1080,
   position 0,0, and leave it alone — the chat source keeps
   moving side to side without affecting this.

   ⚠️ DELIBERATELY ITS OWN SOCKET, not an import of
   modules/websocket.js. That module renders — it builds chat
   rows, reward cards and alerts into a container this page
   does not have. Reaching for it would drag the whole lane in
   behind it. The ~40 lines below are the only part this page
   needs.
--------------------------------------------------------- */

import { maybeFloatEmotes } from "/overlay/chat/modules/floatingEmotes.js";

const WS_URL = "wss://givesachat-cloudflare.benonkoebsch.workers.dev/ws/chat";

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

function stopHeartbeat() {
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeat = setInterval(() => {
    try {
      if (socket?.readyState === WebSocket.OPEN) socket.send("ping");
    } catch { /* the close handler will deal with it */ }
  }, HEARTBEAT_MS);
}

function handle(payload) {
  if (!payload || payload.type !== "chat") return;

  /* ⚠️ TWO PAYLOAD SHAPES, copied from websocket.js.

     Velora and other flat payloads arrive as-is; Beam-relayed
     platforms nest everything under .data. Flattening the
     wrong one gives a message with no html at all, and the
     effect would simply never fire for half the platforms. */
  const msg =
    !payload.data || payload.platform === "velora"
      ? payload
      : { platform: payload.platform, ...payload.data };

  maybeFloatEmotes(msg);
}

function connect() {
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

connect();

/* ---------------------------------------------------------
   Preview, for judging the look without waiting for chat:

     /overlay/floaties/?key=...&demo=1

   Query string only — nothing on the wire can trigger it.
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
