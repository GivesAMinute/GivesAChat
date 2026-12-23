// public/overlay/leaderboard/main.js

/* ---------------------------------------------------------
   ⭐ 1ST / 2ND CLAIM LEADERBOARD

   Two bar charts rising from the bottom of the frame — one
   for viewers who have claimed 1st to the stream, one for
   2nd — shown for a while after someone claims, then gone.

   ⚠️ THE FIGURES ARE VELORA'S, NOT A TALLY WE KEEP.

   Each claim redemption carries counts.lifetime, that
   viewer's all-time total for the reward. The worker stores
   the highest it has seen per person per place, so a first
   sighting records 200 rather than starting them at 1.

   What that cannot do is invent history: someone who claimed
   forty times and never claims again is absent, because
   Velora publishes no endpoint listing redemptions per user.
   The board completes itself as people claim.

   Its own browser source, full frame, uncropped — the chat
   source is cropped to the lane column and would clip this.
--------------------------------------------------------- */

const WS_URL = "wss://givesachat-cloudflare.benonkoebsch.workers.dev/ws/chat";
const API = "/api/claims/leaderboard";

/* Long enough to read a dozen names, short enough that it is
   gone before the moment passes. */
const VISIBLE_MS = 20000;

/* More than this and the bars get too thin to carry an
   avatar. The leaders are the interesting part anyway. */
const MAX_BARS = 8;

const MIN_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30000;
const HEARTBEAT_MS = 25000;

let socket = null;
let backoff = MIN_BACKOFF_MS;
let heartbeat = null;
let hideTimer = null;

const root = document.getElementById("leaderboard");

function withKey(url) {
  const key = new URLSearchParams(location.search).get("key") || "";
  return key ? `${url}?key=${encodeURIComponent(key)}` : url;
}

/* ---------------------------------------------------------
   Rendering
--------------------------------------------------------- */
function buildColumn(place, rows) {
  const col = document.createElement("div");
  col.className = `lb-col lb-${place === "1st" ? "first" : "second"}`;

  const title = document.createElement("div");
  title.className = "lb-title";
  title.textContent = place === "1st" ? "1ST TO THE STREAM" : "2ND TO THE STREAM";
  col.appendChild(title);

  const bars = document.createElement("div");
  bars.className = "lb-bars";

  if (!rows.length) {
    /* An empty axis with nothing on it looks broken. Say why
       it is empty instead — this will be the normal state for
       the first week while the board fills in. */
    const empty = document.createElement("div");
    empty.className = "lb-empty";
    empty.textContent = "No two-time claimers yet";
    bars.appendChild(empty);
    col.appendChild(bars);
    return col;
  }

  /* Heights are relative to the leader, so the tallest bar
     always fills the space whatever the numbers are — a board
     topping out at 4 looks the same as one topping out at 200. */
  const top = Math.max(...rows.map((r) => r.count));

  rows.slice(0, MAX_BARS).forEach((row, i) => {
    const bar = document.createElement("div");
    bar.className = "lb-bar";

    /* Staggered so they grow in sequence rather than snapping
       up as one block. */
    bar.style.setProperty("--delay", `${i * 70}ms`);
    bar.style.setProperty("--h", `${Math.max(12, (row.count / top) * 100)}%`);

    const avatar = document.createElement("div");
    avatar.className = "lb-avatar";
    if (row.avatar) avatar.style.backgroundImage = `url("${row.avatar}")`;
    else avatar.classList.add("lb-avatar-blank");

    const count = document.createElement("div");
    count.className = "lb-count";
    count.textContent = row.count;

    const fill = document.createElement("div");
    fill.className = "lb-fill";

    const name = document.createElement("div");
    name.className = "lb-name";
    name.textContent = row.username;

    bar.append(avatar, count, fill, name);
    bars.appendChild(bar);
  });

  col.appendChild(bars);
  return col;
}

function hide() {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = null;
  root.classList.remove("lb-show");
}

async function show() {
  try {
    const res = await fetch(withKey(API), { headers: { Accept: "application/json" } });
    const data = await res.json();

    const first = Array.isArray(data?.["1st"]) ? data["1st"] : [];
    const second = Array.isArray(data?.["2nd"]) ? data["2nd"] : [];

    /* Nothing to show at all — stay hidden rather than put an
       empty frame on stream. */
    if (!first.length && !second.length) {
      console.log("[Leaderboard] nobody has two or more claims yet — not showing");
      return;
    }

    const cols = document.getElementById("lb-columns");
    cols.replaceChildren(buildColumn("1st", first), buildColumn("2nd", second));

    /* Restarts the entrance if a second claim lands while it
       is still up. */
    root.classList.remove("lb-show");
    void root.offsetWidth;
    root.classList.add("lb-show");

    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, VISIBLE_MS);

    console.log(`[Leaderboard] shown — ${first.length} 1st, ${second.length} 2nd`);
  } catch (err) {
    console.warn("[Leaderboard] could not load:", err);
  }
}

/* ---------------------------------------------------------
   Socket — claims arrive as velora_system / alertType claim
--------------------------------------------------------- */
function handle(payload) {
  if (payload?.type !== "velora_system") return;
  if (payload?.data?.alertType !== "claim") return;

  /* ⚠️ A beat behind the claim on purpose.

     The worker records the new total and broadcasts the card
     from the same event, so fetching immediately can read the
     board before the write lands and show a stale count for
     the very person being celebrated. Two seconds also lets
     the claim card have the screen to itself first. */
  setTimeout(show, 2000);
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
    } catch { /* the close handler deals with it */ }
  }, HEARTBEAT_MS);
}

function connect() {
  try {
    socket = new WebSocket(withKey(WS_URL));
  } catch (err) {
    console.warn("[Leaderboard] could not open socket:", err);
    return reconnect();
  }

  socket.addEventListener("open", () => {
    backoff = MIN_BACKOFF_MS;
    startHeartbeat();
    console.log("[Leaderboard] connected");
  });

  socket.addEventListener("message", (event) => {
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;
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
   Preview without waiting for a claim:

     ?preview=1   sample data — judge the layout
     ?preview=live  the real board, whatever is in it

   ⚠️ THE DEFAULT IS SAMPLE DATA, and that is the point.

   The first version fetched the real board here, which is
   empty until two people have two or more claims recorded —
   so adding the preview URL to OBS showed a blank screen and
   looked broken. A preview that cannot render until the
   feature has been running for weeks is not a preview.

   Marked on screen as sample so it can never be mistaken for
   real standings if the source is left on during a stream.

   Query string only, so nothing on the wire can trigger it.
--------------------------------------------------------- */
const previewMode = new URLSearchParams(location.search).get("preview");

const SAMPLE = {
  "1st": [
    { username: "net-TV", count: 17 },
    { username: "CompTech", count: 11 },
    { username: "Kluma", count: 8 },
    { username: "melbournedoug", count: 6 },
    { username: "PhLoMiX", count: 4 },
    { username: "VPgirl", count: 3 },
    { username: "ELFSAR", count: 2 }
  ],
  "2nd": [
    { username: "CompTech", count: 14 },
    { username: "net-TV", count: 9 },
    { username: "Kluma", count: 5 },
    { username: "PhLoMiX", count: 3 },
    { username: "melbournedoug", count: 2 }
  ]
};

function showSample() {
  const cols = document.getElementById("lb-columns");
  cols.replaceChildren(
    buildColumn("1st", SAMPLE["1st"]),
    buildColumn("2nd", SAMPLE["2nd"])
  );

  document.body.classList.add("lb-sample");

  root.classList.remove("lb-show");
  void root.offsetWidth;
  root.classList.add("lb-show");

  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, VISIBLE_MS);
}

if (previewMode === "1") {
  console.log("[Leaderboard] preview — SAMPLE data, not real standings");
  showSample();
  setInterval(showSample, VISIBLE_MS + 3000);
} else if (previewMode === "live") {
  console.log("[Leaderboard] preview — real board");
  show();
  setInterval(show, VISIBLE_MS + 3000);
}
