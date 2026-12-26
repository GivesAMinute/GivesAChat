// givesachat-cloudflare/src/veloraClaimCounts.js

/* ---------------------------------------------------------
   ⭐ ALL-TIME CLAIM COUNTS, STRAIGHT FROM VELORA.

     GET /api/integrations/oauth/channel-points/rewards/:rewardId/counts
     scope: channel:points:read

   Added by Sage at Velora after we asked for it: every viewer
   who has ever redeemed a reward, with their total and their
   first and last time, highest first, 50 at a time (perPage up
   to 100).

   This replaces the thing the leaderboard could never do.
   Before it, the board could only learn from claims it watched
   happen — a viewer with forty claims who never claimed again
   simply did not exist. Now the whole history is readable, so
   the board is a mirror of Velora's own figures rather than a
   tally we maintain and hope is right.

   ⚠️ THE PARSER HERE IS DELIBERATELY TOLERANT.

   I have not seen a real response from this endpoint — it went
   live minutes before we started, and Sage said ours may be the
   first real call. The last time I built a leaderboard against
   an unseen shape I filled it with numbers from my own preview
   mock and Benon read them out live on stream.

   So: every field is read under several plausible names, a row
   that yields no count is SKIPPED rather than recorded as zero,
   and the caller can ask for the raw first page to see what
   actually came back. Once the real shape is confirmed this can
   collapse to three lines.
--------------------------------------------------------- */

const API = "https://api.velora.tv/api/integrations/oauth";

/* Velora's own answer to "which built-in reward is this", as
   used by {Place}. Preferred over our hard-coded reward ids,
   which change if a reward is ever recreated. */
const BUILT_IN_PLACE = { first: "1st", second: "2nd" };

export function placeFromBuiltInType(builtInType) {
  const key = String(builtInType || "").trim().toLowerCase();
  return BUILT_IN_PLACE[key] || null;
}

/* ---------------------------------------------------------
   Pull the first value present out of a row, trying each name
   in turn. Nested objects are followed with dots.
--------------------------------------------------------- */
function pick(row, paths) {
  for (const path of paths) {
    let v = row;
    for (const part of path.split(".")) {
      if (v == null || typeof v !== "object") { v = undefined; break; }
      v = v[part];
    }
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
}

/* ---------------------------------------------------------
   ⭐ ONE VIEWER'S ROW, NORMALISED.

   Returns null when there is no usable count. A row we cannot
   read is worse than a row we drop: dropped, the viewer is
   missing and someone notices; recorded as zero, the board
   silently reports a regular claimer as having never claimed.
--------------------------------------------------------- */
export function normaliseCountRow(row) {
  if (!row || typeof row !== "object") return null;

  const count = Number(
    pick(row, ["count", "total", "redemptions", "lifetime", "times", "redemptionCount"])
  );
  if (!Number.isFinite(count) || count <= 0) return null;

  /* ⭐ userId, not username — Sage's own heads-up: "match people
     by userId, not by name, so it still works if somebody
     changes theirs". */
  const userId = pick(row, ["userId", "user_id", "user.id", "id"]);
  if (!userId) return null;

  const username = pick(row, [
    "username", "user.username", "displayName", "user.displayName",
    "display_name", "user.display_name", "name", "user.name"
  ]);

  return {
    userId: String(userId),
    username: username ? String(username) : String(userId),
    avatar: pick(row, ["avatarUrl", "user.avatarUrl", "avatar_url", "user.avatar_url", "avatar"]),
    count,
    firstAt: pick(row, ["firstAt", "first_at", "firstRedeemedAt", "first"]),
    lastAt: pick(row, ["lastAt", "last_at", "lastRedeemedAt", "last"])
  };
}

/* The array of rows, wherever this response happens to keep it. */
function rowsFrom(body) {
  if (Array.isArray(body)) return body;

  for (const key of ["items", "data", "counts", "results", "viewers", "users", "rows"]) {
    if (Array.isArray(body?.[key])) return body[key];
  }

  /* data.items — a page wrapped twice. */
  for (const outer of ["data", "page", "result"]) {
    const inner = body?.[outer];
    if (inner && typeof inner === "object") {
      for (const key of ["items", "data", "counts", "results", "viewers", "rows"]) {
        if (Array.isArray(inner[key])) return inner[key];
      }
    }
  }

  return [];
}

/* ---------------------------------------------------------
   Every viewer who has ever redeemed one reward.

   Paginates to the end rather than taking the first page: with
   180 firsts across an unknown number of people, one page of
   50 would quietly truncate the board and look complete.
--------------------------------------------------------- */
export async function fetchRewardCounts(token, rewardId, opts = {}) {
  const perPage = Math.min(Number(opts.perPage) || 100, 100);
  const maxPages = Number(opts.maxPages) || 20;

  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };

  const out = [];
  const seen = new Set();
  let rawFirstPage = null;
  let pages = 0;

  for (let page = 1; page <= maxPages; page++) {
    const url =
      `${API}/channel-points/rewards/${encodeURIComponent(rewardId)}/counts` +
      `?page=${page}&perPage=${perPage}`;

    const res = await fetch(url, { headers });

    if (!res.ok) {
      /* Page 1 failing is a real error worth surfacing; a later
         page failing has already given us most of the board, so
         it is reported as a partial rather than throwing the
         good pages away. */
      if (page === 1) throw new Error(`counts ${rewardId} -> ${res.status}`);
      return { rows: out, rawFirstPage, pages, partial: true, lastStatus: res.status };
    }

    const body = await res.json();
    if (page === 1) rawFirstPage = body;

    const rows = rowsFrom(body);
    pages = page;

    for (const row of rows) {
      const entry = normaliseCountRow(row);
      if (!entry) continue;

      /* A viewer appearing on two pages would otherwise be
         counted twice if the caller ever sums these. */
      if (seen.has(entry.userId)) continue;
      seen.add(entry.userId);

      out.push(entry);
    }

    /* A short page is the last page. */
    if (rows.length < perPage) break;
  }

  return { rows: out, rawFirstPage, pages, partial: false };
}

/* ---------------------------------------------------------
   ⭐ WHICH REWARDS ARE THE CLAIMS.

   builtInType first — Velora's own answer, and the one that
   survives the rewards being recreated or renamed. The
   hard-coded ids stay as the fallback for the opposite case:
   builtInType arriving null, which it did on every payload we
   captured before Sage's fix.
--------------------------------------------------------- */
export async function findClaimRewards(token, fallbackIds = []) {
  const res = await fetch(`${API}/channel-points/rewards`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
  });
  if (!res.ok) throw new Error(`rewards -> ${res.status}`);

  const body = await res.json();
  const list = Array.isArray(body) ? body : body?.rewards || body?.items || [];

  const found = { "1st": null, "2nd": null };

  for (const reward of list) {
    const place = placeFromBuiltInType(reward?.builtInType);
    if (place && !found[place]) {
      found[place] = { id: reward.id, name: reward.name || null, via: "builtInType" };
    }
  }

  /* Fallback: the ids we have been matching on all along. */
  const byId = ["1st", "2nd"];
  for (let i = 0; i < byId.length; i++) {
    const place = byId[i];
    if (found[place] || !fallbackIds[i]) continue;

    const reward = list.find((r) => r?.id === fallbackIds[i]);
    if (reward) {
      found[place] = { id: reward.id, name: reward.name || null, via: "rewardId" };
    }
  }

  return { rewards: found, total: list.length };
}
