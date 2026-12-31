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

/* Fourteen at the wider size. The chart spans 80% of the
   1920 frame, which is 1536px: fourteen 88px bars with 16px
   gaps need 1440. Beyond that they get too thin to carry an
   avatar. */
const MAX_BARS = 14;

/* ⚠️ The claim timings that used to live here — AFTER_CARD_MS
   and the two milestone holds — moved into
   /overlay/shared/claimSequence.js, because the popups source
   needs the same numbers and two copies would drift.

   ⚠️ VISIBLE_MS above must stay equal to CHART_MS there: this
   file decides how long the chart shows, and the shared module
   decides when the next claim may start, which is computed
   from that same length. */
import { createClaimSequencer } from "/overlay/shared/claimSequence.js";

const reserveClaimSlot = createClaimSequencer("Leaderboard");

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
    if (row.avatar) {
      avatar.style.backgroundImage = `url("${row.avatar}")`;
    } else {
      /* ---------------------------------------------------------
         ⭐ A LETTER, NOT AN EMPTY DISC.

         Velora's counts endpoint returns no avatar, so every
         viewer synced from history arrives without one — twenty
         identical grey circles on a chart whose whole job is
         telling people apart. They fill in individually as each
         person claims again, since the redemption does carry an
         avatar, but that could take months for the long tail.

         textContent, so a username can never be markup.
      --------------------------------------------------------- */
      avatar.classList.add("lb-avatar-blank");
      avatar.textContent = String(row.username || "?").trim().charAt(0).toUpperCase();
    }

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

/* ---------------------------------------------------------
   ⭐ ONE CHART, FOR THE PLACE THAT WAS JUST CLAIMED.

   A 1st claim shows the 1st board and nothing else; a 2nd
   claim shows the 2nd. They are never on screen together.

   The two are separate competitions, and showing both made
   the one that mattered compete for attention with the one
   that did not. It also halved the width available, which is
   why each column could only carry eight bars.
--------------------------------------------------------- */
async function show(place) {
  if (place !== "1st" && place !== "2nd") return;

  try {
    const res = await fetch(withKey(API), { headers: { Accept: "application/json" } });
    const data = await res.json();

    const rows = Array.isArray(data?.[place]) ? data[place] : [];

    /* Nothing worth charting for THIS place — stay hidden
       rather than put an empty axis on stream. The other
       place having entries is irrelevant now. */
    if (!rows.length) {
      console.log(`[Leaderboard] no two-time ${place} claimers yet — not showing`);
      return;
    }

    const cols = document.getElementById("lb-columns");
    cols.replaceChildren(buildColumn(place, rows));

    /* Restarts the entrance if a second claim lands while it
       is still up. */
    root.classList.remove("lb-show");
    void root.offsetWidth;
    root.classList.add("lb-show");

    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, VISIBLE_MS);

    console.log(`[Leaderboard] shown — ${place}, ${rows.length} entries`);
  } catch (err) {
    console.warn("[Leaderboard] could not load:", err);
  }
}

/* ---------------------------------------------------------
   Socket — claims arrive as velora_system / alertType claim
--------------------------------------------------------- */
function handle(payload) {
  if (payload?.type !== "velora_system") return;

  /* ---------------------------------------------------------
     ⭐ SAY WHAT ARRIVED, BEFORE DECIDING ANYTHING.

     Both claims were redeemed on stream and this chart never
     appeared, and there was no way to tell which of three
     things happened: the event never reached the page, it
     arrived in a shape the test below rejects, or the chart
     drew off-screen.

     So every velora_system payload is now named on its way
     past, accepted or not. One line per stream alert, which is
     a handful an hour — and the first thing to look at in the
     source's Inspect console next time.
  --------------------------------------------------------- */
  console.log(
    `[Leaderboard] velora_system alertType=${JSON.stringify(payload?.data?.alertType)} ` +
    `place=${JSON.stringify(payload?.data?.place)} ` +
    `builtInType=${JSON.stringify(payload?.data?.builtInType)} ` +
    `times=${JSON.stringify(payload?.data?.times)}`
  );

  if (payload?.data?.alertType !== "claim") return;

  /* ---------------------------------------------------------
     Which board to show is decided by the claim itself —
     `place` as computed by the worker, or Velora's own
     builtInType if some other path built this card without
     resolving place. Reading both costs nothing and removes a
     whole class of "the card showed but the chart did not".
  --------------------------------------------------------- */
  const builtIn = String(payload.data.builtInType || "").trim().toLowerCase();

  const place =
    payload.data.place ||
    (builtIn === "first" ? "1st" : builtIn === "second" ? "2nd" : null);

  if (place !== "1st" && place !== "2nd") {
    console.warn("[Leaderboard] claim with no readable place — not showing");
    return;
  }

  /* ---------------------------------------------------------
     ⭐ AFTER the claim card, not alongside it.

     Five seconds, so the card announcing the claim has the
     screen to itself first and the chart reads as the
     follow-up rather than competing with it.

     It also has to be at least a moment: the worker records
     the new total and broadcasts the card from the same
     event, so fetching immediately can read the board before
     the write lands and show a stale count for the very
     person being celebrated.
  --------------------------------------------------------- */
  /* ---------------------------------------------------------
     ⭐ THE SLOT, NOT A FIXED DELAY.

     This used to be "five seconds after the card, unless it is
     a century claim". That is right for one claim and wrong
     for two: 1st and 2nd are usually claimed seconds apart, so
     the 2nd card landed on top of the 1st chart.

     The sequencer answers "when does this claim get the
     screen", accounting for anything still running — including
     the century takeover, whose timing moved into the shared
     module so the popups source and this one cannot disagree
     about how long it lasts.

     Reserved on arrival, not inside the timeout: two claims in
     the same tick would otherwise both be told the screen is
     free.
  --------------------------------------------------------- */
  const { chartDelayMs, milestone } = reserveClaimSlot(place, payload.data.times);

  console.log(
    `[Leaderboard] ${place} claim${milestone ? " (century)" : ""} — ` +
    `chart in ${(chartDelayMs / 1000).toFixed(1)}s`
  );

  setTimeout(() => show(place), chartDelayMs);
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
  /* One socket, always — the floaties source ended up with
     several and handled every message twice. */
  if (socket && socket.readyState <= WebSocket.OPEN) return;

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

/* ⭐ Build stamp and viewport, printed on load. Says in one
   line whether this source is running current code and whether
   OBS gave it the whole frame — the two questions that cost
   several rounds on the floaties source. */
console.log(
  `[Leaderboard] build v134 — canvas ${window.innerWidth} x ${window.innerHeight}` +
  (window.innerWidth === 1920 && window.innerHeight === 1080
    ? " ✓"
    : "  ⚠ NOT 1920x1080 — set the OBS source to 1920x1080 at position 0,0")
);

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

/* ---------------------------------------------------------
   ⭐ OBVIOUSLY FAKE NAMES, ON PURPOSE.

   This sample used to read net-TV 17, CompTech 11, Kluma 8 —
   real viewers with plausible figures. I then seeded those
   exact numbers into the live board as though they were
   history, and Benon read them out on stream. They were never
   anything but the mock sitting in this file.

   So the placeholders are now names no viewer could have and
   counts no one could reach. If this data ever leaks into
   something real again, it is unmistakable at a glance rather
   than quietly believable.

   Ten rows, to exercise the same BOARD_SIZE the real board is
   capped at.
--------------------------------------------------------- */
const SAMPLE = {
  "1st": [
    { username: "SAMPLE-ONE", count: 99 },
    { username: "SAMPLE-TWO", count: 88 },
    { username: "SAMPLE-THREE", count: 77 },
    { username: "SAMPLE-FOUR", count: 66 },
    { username: "SAMPLE-FIVE", count: 55 },
    { username: "SAMPLE-SIX", count: 44 },
    { username: "SAMPLE-SEVEN", count: 33 },
    { username: "SAMPLE-EIGHT", count: 22 },
    { username: "SAMPLE-NINE", count: 11 },
    { username: "SAMPLE-TEN", count: 9 }
  ],
  "2nd": [
    { username: "SAMPLE-ONE", count: 99 },
    { username: "SAMPLE-TWO", count: 77 },
    { username: "SAMPLE-THREE", count: 55 },
    { username: "SAMPLE-FOUR", count: 44 },
    { username: "SAMPLE-FIVE", count: 33 },
    { username: "SAMPLE-SIX", count: 22 },
    { username: "SAMPLE-SEVEN", count: 18 },
    { username: "SAMPLE-EIGHT", count: 14 },
    { username: "SAMPLE-NINE", count: 11 },
    { username: "SAMPLE-TEN", count: 9 }
  ]
};

/* Alternates, because only one is ever shown for real — and
   both layouts still need judging. */
let samplePlace = "1st";

function showSample() {
  const place = samplePlace;
  samplePlace = place === "1st" ? "2nd" : "1st";

  const cols = document.getElementById("lb-columns");
  cols.replaceChildren(buildColumn(place, SAMPLE[place]));

  document.body.classList.add("lb-sample");

  root.classList.remove("lb-show");
  void root.offsetWidth;
  root.classList.add("lb-show");

  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, VISIBLE_MS);
}

if (previewMode === "1") {
  console.log("[Leaderboard] preview — SAMPLE data, alternating 1st / 2nd");
  showSample();
  setInterval(showSample, VISIBLE_MS + 3000);
} else if (previewMode === "live") {
  console.log("[Leaderboard] preview — real board, alternating 1st / 2nd");
  let p = "1st";
  const tick = () => { show(p); p = p === "1st" ? "2nd" : "1st"; };
  tick();
  setInterval(tick, VISIBLE_MS + 3000);
}
