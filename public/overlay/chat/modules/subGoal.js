// public/overlay/chat/modules/subGoal.js

/* ---------------------------------------------------------
   ⭐ SUB GOAL BAR — drawn by us, not embedded.

   Velora publishes a ready-made overlay widget for this and
   the obvious thing is to drop its URL in an iframe. That
   cannot work: their pages are served with

     content-security-policy: … frame-ancestors 'self' …

   so any origin but velora.tv is refused by the browser, and
   a refused iframe paints a WHITE BOX over the stream. That is
   what happened on 10 Dec 2026, and no sandbox flag,
   referrerpolicy or CSS on our side changes a server's mind.

   So the worker reads the goal through
   /api/integrations/oauth/goals (scope channel:read, already
   granted) and this draws it, which also means it matches the
   GIVERS bar's neon instead of Velora's house style and lives
   wherever the header lives.
--------------------------------------------------------- */

/* Matches the viewer count's cadence, and for the same reason.
   A goal moves when somebody subscribes — a handful of times a
   stream at most — so polling harder just burns requests. The
   worker caches for 15s on top of this, so several open
   overlays do not each reach Velora. */
const GOAL_POLL_MS = 30000;

let lastPercent = null;
let loggedOnce = false;

function el(id) {
  return document.getElementById(id);
}

export async function fetchSubGoal() {
  /* Same key the overlay was opened with — works for both the
     operator's OVERLAY_KEY and a viewer's VIEWER_KEY. */
  const key = new URLSearchParams(location.search).get("key") || "";
  const url = `/api/velora/goals?key=${encodeURIComponent(key)}`;

  const box = el("subgoal-box");
  if (!box) return;

  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    const data = await res.json();

    const goal = data?.goal || null;

    /* ---------------------------------------------------------
       First response only, so ?debug=1 can answer the one
       question a blank bar cannot: did Velora return a goal?

       Logged once rather than every 30s — a poll that narrates
       itself forever buries everything else in the panel, and
       the answer does not change on its own.
    --------------------------------------------------------- */
    if (!loggedOnce) {
      loggedOnce = true;
      console.log(
        `[Header] sub goal: ok=${data?.ok} ` +
        `goal=${goal ? JSON.stringify(goal) : "null"}` +
        (data?.error ? ` error=${data.error}` : "")
      );
    }

    /* ⭐ NO GOAL MEANS NO BAR.

       An empty track sitting on the overlay reads as broken,
       and the streamer cannot tell "no goal set" from "the
       request failed". Hidden outright in both cases, which is
       also what happens when Velora is unreachable — the bar
       simply is not there rather than showing a wrong number. */
    if (!goal || !goal.target) {
      box.classList.add("subgoal-hidden");
      return;
    }

    box.classList.remove("subgoal-hidden");

    const title = el("subgoal-title");
    const count = el("subgoal-count");
    const fill = el("subgoal-fill");

    if (title) title.textContent = goal.title || "Goal";
    if (count) count.textContent = `${goal.current} / ${goal.target}`;

    const percent = Math.max(0, Math.min(100, Number(goal.percent) || 0));
    if (fill) fill.style.width = `${percent}%`;

    /* A small pop when the goal actually moves, matching the
       viewer count's behaviour. Only on an increase: a goal
       being reset downward should not celebrate. */
    if (lastPercent !== null && percent > lastPercent && count) {
      count.classList.remove("viewer-pop");
      void count.offsetWidth;          // force reflow so it retriggers
      count.classList.add("viewer-pop");
    }

    lastPercent = percent;
  } catch (err) {
    console.warn("[Header] Sub goal error:", err);

    /* Hide rather than freeze on a stale number. */
    box.classList.add("subgoal-hidden");
  }
}

export function setupSubGoal() {
  fetchSubGoal();
  setInterval(fetchSubGoal, GOAL_POLL_MS);
}
