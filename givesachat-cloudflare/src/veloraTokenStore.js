// givesachat-cloudflare/src/veloraTokenStore.js

/* ---------------------------------------------------------
   Alert sample retention.

   3 per event type so a shape can be compared against itself
   (is reward.name ALWAYS null, or was that one payload?), and a
   40 overall ceiling so a new event type appearing upstream
   cannot grow this without bound.
--------------------------------------------------------- */
const PER_TYPE_SAMPLES = 3;
const MAX_SAMPLES = 40;

/* ---------------------------------------------------------
   ⭐ LEADERBOARD KEYS — userId, falling back to the name.

   Velora's own advice, and the right call: a viewer who renames
   keeps one row instead of becoming two.

   The fallback exists because a claim with no id on it must
   still be recorded. Such a row is keyed "name:net-tv", which
   is visibly a fallback in /leaderboard/raw rather than
   something that looks like an id.
--------------------------------------------------------- */
/* ---------------------------------------------------------
   ⭐ HOW MANY BARS THE CHART GETS.

   The real history is 14 people on 1st and 19 on 2nd — the
   preview mock had a handful, which is why nothing about the
   layout anticipated this. Across 80% of 1920 that is about
   110px per bar with a name under each, and the tail is all
   2s and 3s.

   Ten is where the bars stay wide enough to read and the chart
   still says something: on 1st that spans 53 down to 3, which
   is the actual contest. Applied in the store rather than the
   overlay so every surface agrees on what the board IS.
--------------------------------------------------------- */
const BOARD_SIZE = 10;

/* ---------------------------------------------------------
   ⭐ NOT REAL CLAIMERS.

   TestAccountOnly has 2 firsts and 1 second from testing, which
   is enough to clear the "two or more" filter and draw a bar on
   stream next to people with a genuine 53.

   Matched on the account's userId as well as the name: the name
   is what is readable here, the id is what survives a rename.
   Both, because either alone has a failure mode — the id list
   needs updating if a test account is recreated, and the name
   list breaks the moment someone renames.
--------------------------------------------------------- */
const EXCLUDED_USER_IDS = new Set([
  "037ed60d-fd10-4a84-95cb-ab6293538270"   // TestAccountOnly
]);

const EXCLUDED_NAMES = new Set(["testaccountonly"]);

function isExcludedFromBoard(entry) {
  if (entry?.userId && EXCLUDED_USER_IDS.has(String(entry.userId))) return true;

  const name = String(entry?.username || "").trim().toLowerCase();
  return name !== "" && EXCLUDED_NAMES.has(name);
}

function claimKey(entry) {
  if (entry?.userId) return `id:${String(entry.userId)}`;
  return `name:${String(entry?.username || "").toLowerCase()}`;
}

/* ---------------------------------------------------------
   ⭐ FOLD AN OLD ROW INTO THE NEW KEY.

   The board already holds rows written under the pre-userId
   scheme — a bare lowercased username. When a claim arrives
   with an id for someone who has one of those, their history
   would otherwise start again from nothing.

   So on the first id-keyed write for a viewer, their old row is
   found by name, carried across, and deleted. Runs once per
   viewer and then never again.

   Returns the carried-over row, or null when there was nothing
   to carry.
--------------------------------------------------------- */
function migrateKey(place, entry, newKey) {
  const name = String(entry?.username || "").toLowerCase();
  if (!name) return null;

  for (const oldKey of [name, `name:${name}`]) {
    if (oldKey === newKey) continue;

    const old = place[oldKey];
    if (!old) continue;

    delete place[oldKey];
    console.log(`[LEADERBOARD] migrated ${oldKey} -> ${newKey}`);
    return old;
  }

  return null;
}

export class VeloraTokenStore {
  constructor(state) {
    this.state = state;
    this.storage = state.storage;
  }

  async getTokens() {
    try {
      const stored = await this.storage.get("tokens");
      return stored || null;
    } catch {
      return null;
    }
  }

  async saveTokens(json) {
    const data = {
      access_token: json.access_token,
      refresh_token: json.refresh_token || null,
      expires_in: json.expires_in,
      expires_at: Date.now() + (json.expires_in * 1000),
      saved_at: Date.now(),

      /* ⭐ Recorded so /velora/status can answer "does this
         token actually hold channel:read?" without anyone
         guessing from the scope list in veloraAuth.js.

         Scopes are stamped at ISSUE time, so that list is what
         the NEXT login will request, not what the current token
         has. On 10 Dec the sub goal needed channel:read and the
         only way to know whether it was present was to re-run
         the whole OAuth flow and read the confirmation page. */
      scope: json.scope || null
    };

    await this.storage.put("tokens", data);
    return data;
  }

  async fetch(request) {
    try {
      const url = new URL(request.url);

      if (url.pathname.endsWith("/get")) {
        const tokens = await this.getTokens();
        return new Response(JSON.stringify(tokens || {}), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      if (url.pathname.endsWith("/set")) {
        const body = await request.json();
        await this.saveTokens(body);

        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      /* -----------------------------------------------------
         OAuth state — issued with the authorize redirect and
         consumed once on callback, so a third party cannot
         complete the flow with their own account and take over
         the token store.
      ----------------------------------------------------- */
      /* -----------------------------------------------------
         Reward snapshot — every name and description exactly as
         they were before a bulk rename.

         Written BEFORE the first PATCH, never after. A rename
         that fails halfway is the case this exists for, and a
         snapshot taken at the end would record the damage rather
         than the way back.
      ----------------------------------------------------- */
      /* -----------------------------------------------------
         Alert sample log — real alert payloads, verbatim.

         Raids happen a few times a week and cannot be summoned on
         demand. A test alert is NOT a substitute: the test carries
         username, displayName AND templateData.username, while the
         two real raids we have seen carried none of them. Twice
         now a fix has been reasoned out from the test payload and
         twice it has missed.

         So the real thing gets captured when it happens, and read
         back afterwards.
      ----------------------------------------------------- */
      /* ---------------------------------------------------------
         ⭐ KEEP A QUOTA PER EVENT TYPE, NOT ONE GLOBAL LIST.

         This was a flat "newest 10 wins", which loses precisely
         the events worth capturing. A real 120-Volts send was
         evicted by a burst of ten channel point redemptions
         seconds later, so when the payload was finally needed the
         log held ten copies of the same uninteresting shape and no
         Volts at all.

         Rare events are the whole point of this buffer. A
         redemption happens constantly and its shape is already
         known; a Volts send or a raid might happen twice a stream
         and is exactly what nobody has a sample of.

         So each event type gets its own slots and can only evict
         itself. Redemptions can burst as much as they like now
         without costing us anything else.
      --------------------------------------------------------- */
      if (url.pathname.endsWith("/alerts/sample")) {
        const body = await request.json();
        const log = (await this.storage.get("alert-samples")) || [];

        const entry = { at: Date.now(), ...body };
        const typeOf = (e) => String(e?.event || e?.payload?.event || "unknown");
        const kind = typeOf(entry);

        /* Newest first within a type, and the types keep their
           relative order so the log still reads chronologically
           for anything arriving at a normal rate. */
        const kept = [entry];
        let sameKind = 1;

        for (const old of log) {
          if (typeOf(old) === kind) {
            if (sameKind >= PER_TYPE_SAMPLES) continue;
            sameKind++;
          }
          kept.push(old);
        }

        await this.storage.put("alert-samples", kept.slice(0, MAX_SAMPLES));

        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      /* -----------------------------------------------------
         Tonight's 1st / 2nd GIVER claims, for the song game.

         The song-request bridge on the Mac is only started when
         the game begins - long after the claims at the top of the
         stream. So the latest claim of each place is kept here
         and read back at /api/claims.
      ----------------------------------------------------- */
      if (url.pathname.endsWith("/giver-claims/save")) {   // (not ".../put" or ".../get": "/get" above returns the tokens)
        const c = await request.json();
        const claims = (await this.storage.get("giver-claims")) || {};
        if (c && (c.place === "1st" || c.place === "2nd")) {
          claims[c.place] = c;
          await this.storage.put("giver-claims", claims);
        }
        return new Response("ok");
      }

      if (url.pathname.endsWith("/giver-claims/list")) {
        const claims = (await this.storage.get("giver-claims")) || {};
        return new Response(JSON.stringify(claims), { headers: { "Content-Type": "application/json" } });
      }

      /* -----------------------------------------------------
         ⭐ THE CLAIM LEADERBOARD — all-time, per place.

         Separate from "giver-claims" above, which holds only
         TONIGHT'S latest claim of each place for the song
         game and is overwritten every stream.

         ⚠️ WE STORE A TOTAL, NOT A TALLY. Every claim
         redemption carries counts.lifetime — Velora's own
         all-time figure for that viewer and that reward — so
         the first claim we ever see from someone already
         tells us they are on 200, rather than starting them
         at 1.

         Kept as a MAXIMUM rather than overwritten, so an
         event that arrives with the count missing (it is null
         on some payloads, and renders as 1) can never knock a
         real total back down to 1.

         The honest limitation: a viewer who claimed forty
         times and never claims again will not appear at all.
         There is no Velora endpoint that lists redemptions
         per user, so this can only learn from claims it sees.
      ----------------------------------------------------- */
      if (url.pathname.endsWith("/leaderboard/record")) {
        const c = await request.json();

        if (!c?.username || (c.place !== "1st" && c.place !== "2nd")) {
          return new Response("ignored");
        }

        const board = (await this.storage.get("claim-leaderboard")) || {};
        const place = (board[c.place] ||= {});

        /* ---------------------------------------------------------
           ⭐ KEYED BY userId, NOT BY NAME.

           Sage at Velora, unprompted: "match people by userId, not
           by name, so it still works if somebody changes theirs".
           A rename under name-keying splits one person into two
           half-height bars and loses whichever history the chart
           does not happen to show.

           Names are still carried, as DISPLAY, and the newest one
           wins — which is the whole point: the key never moves and
           the label follows the viewer.

           Falls back to the lowercased name when no userId is on
           the payload, so a claim is never dropped for want of an
           id. migrateKey() below folds such an entry into the real
           one as soon as an id does arrive.
        --------------------------------------------------------- */
        const key = claimKey(c);
        const prev = place[key] || migrateKey(place, c, key) || {};

        /* ---------------------------------------------------------
           ⭐ TWO SOURCES FOR THE NUMBER, because Velora's is not
              always there.

           lifetime  counts.lifetime from the redemption — the
                     true all-time total, and worth far more than
                     anything we can derive, since it is correct
                     on the very first claim we see.

           seen      our own tally of claims observed here.

           The leaderboard was empty after a real stream because
           counts.lifetime came through null — an earlier tail had
           already shown "[CLAIM] … counts=null" — so every entry
           recorded as 0 and the "two or more" filter dropped the
           lot. A board that can only work when an optional field
           is present is a board that silently does not work.

           So the count is whichever is higher. With the lifetime
           present it is exact immediately; without it the board
           still builds, just from the moment we started watching.
        --------------------------------------------------------- */
        const incoming = Number(c.times);
        const lifetime = Math.max(
          Number(prev.lifetime) || 0,
          Number.isFinite(incoming) && incoming > 0 ? incoming : 0
        );

        const seen = (Number(prev.seen) || 0) + 1;

        /* ---------------------------------------------------------
           ⭐ baseline + seen, NOT max(baseline, seen).

           The seeded figure is history we were not here for, and
           the tally is what we have watched since — so they ADD.

           Getting this wrong is subtle and would look fine for
           weeks: seed net-TV at 17, and with a max() the next
           claim gives seen=1, max(17,1) = 17. The number would
           sit frozen at 17 claim after claim, and the moment
           anyone noticed would be long after the cause.
        --------------------------------------------------------- */
        const baseline = Number(prev.baseline) || 0;

        place[key] = {
          userId: c.userId ? String(c.userId) : prev.userId || null,
          username: c.username,
          baseline,
          lifetime,
          seen,
          count: Math.max(lifetime, baseline + seen),
          avatar: c.avatar || prev.avatar || null,
          at: Date.now()
        };

        await this.storage.put("claim-leaderboard", board);
        return new Response("ok");
      }

      /* -----------------------------------------------------
         ⭐ SEED — history from before we were counting.

         counts.lifetime arrives null on every claim observed,
         so the board can only count from the day it was
         switched on. This writes the figures that came before
         as a BASELINE, and the live tally adds to it.

         Body: { "1st": { "net-TV": 17 }, "2nd": { ... } }
         or   { "1st": { "net-TV": { "count": 17, "avatar": "https://..." } } }

         Idempotent: it SETS the baseline rather than adding to
         it, so running the same seed twice is harmless. That
         matters because the obvious alternative — adding —
         would silently double everyone on a re-run, and a
         leaderboard that is quietly wrong is worse than one
         that is obviously empty.
      ----------------------------------------------------- */
      if (url.pathname.endsWith("/leaderboard/seed")) {
        const body = await request.json();
        const board = (await this.storage.get("claim-leaderboard")) || {};

        let written = 0;

        for (const p of ["1st", "2nd"]) {
          const rows = body?.[p];
          if (!rows || typeof rows !== "object") continue;

          const place = (board[p] ||= {});

          for (const [username, raw] of Object.entries(rows)) {
            const value = typeof raw === "object" && raw !== null ? raw : { count: raw };
            const baseline = Number(value.count);

            if (!Number.isFinite(baseline) || baseline < 0) continue;

            const key = username.toLowerCase();
            const prev = place[key] || {};
            const seen = Number(prev.seen) || 0;
            const lifetime = Number(prev.lifetime) || 0;

            place[key] = {
              username,                     // seeded casing wins — it is hand-entered
              baseline,
              lifetime,
              seen,
              count: Math.max(lifetime, baseline + seen),
              avatar: value.avatar || prev.avatar || null,
              at: prev.at || Date.now()
            };

            written++;
          }
        }

        await this.storage.put("claim-leaderboard", board);
        return new Response(JSON.stringify({ ok: true, written }), {
          headers: { "Content-Type": "application/json" }
        });
      }

      /* -----------------------------------------------------
         ⭐ SYNC — the board becomes a mirror of Velora's figures.

         Body: { "1st": [ { userId, username, avatar, count,
                            firstAt, lastAt } ], "2nd": [ ... ] }

         Unlike /leaderboard/seed, which writes a BASELINE that
         the live tally then adds to, this REPLACES the count
         outright. That is correct here and wrong there: a seed
         is history we were not present for, while this is
         Velora's own all-time total, already including every
         claim we have watched. Adding our tally to it would
         double-count every claim since the last sync.

         So `seen` is reset to 0 at the same time: it exists to
         carry the board between syncs, and the moment an
         authoritative total lands, everything it was carrying
         is already inside that total.

         Rows absent from the sync are LEFT ALONE rather than
         deleted — a partial page or a failed later request
         would otherwise wipe real history. Deliberately
         idempotent: run it as often as you like.
      ----------------------------------------------------- */
      if (url.pathname.endsWith("/leaderboard/sync")) {
        const body = await request.json();
        let board = (await this.storage.get("claim-leaderboard")) || {};

        /* ---------------------------------------------------------
           ⭐ reset — throw the old board away first.

           Needed once, for a specific reason: this board still
           holds the figures I invented. They were sample data in
           a preview mock, I seeded them as though they were real,
           and Benon read them out live on stream. A sync alone
           does not remove them, because a viewer who only exists
           in my invention appears in no response from Velora and
           so is never overwritten.

           Not the default. Clearing before writing means a sync
           that then fails leaves an empty board, which is why
           every other path here is additive.
        --------------------------------------------------------- */
        const removed = [];

        if (body?.reset === true) {
          for (const p of ["1st", "2nd"]) {
            for (const e of Object.values(board[p] || {})) {
              removed.push(`${p} ${e.username} (${e.count})`);
            }
          }
          board = {};
          console.log(`[LEADERBOARD] reset — discarded ${removed.length} rows`);
        }

        let written = 0;
        const changed = [];

        for (const p of ["1st", "2nd"]) {
          const rows = body?.[p];
          if (!Array.isArray(rows)) continue;

          const place = (board[p] ||= {});

          for (const row of rows) {
            const count = Number(row?.count);
            if (!Number.isFinite(count) || count < 0) continue;
            if (!row?.userId && !row?.username) continue;

            const key = claimKey(row);
            const prev = place[key] || migrateKey(place, row, key) || {};

            if ((Number(prev.count) || 0) !== count) {
              changed.push(`${p} ${row.username}: ${prev.count || 0} -> ${count}`);
            }

            place[key] = {
              userId: row.userId ? String(row.userId) : null,
              username: row.username || prev.username || String(row.userId),

              /* Velora's total is now the whole story, so the
                 three-way max() the old record path needed is
                 gone: baseline IS the count, and seen restarts. */
              baseline: count,
              lifetime: count,
              seen: 0,
              count,

              avatar: row.avatar || prev.avatar || null,
              firstAt: row.firstAt || prev.firstAt || null,
              lastAt: row.lastAt || prev.lastAt || null,
              syncedAt: Date.now(),
              at: prev.at || Date.now()
            };

            written++;
          }
        }

        await this.storage.put("claim-leaderboard", board);

        return new Response(
          JSON.stringify({ ok: true, written, changed, removed }, null, 2),
          { headers: { "Content-Type": "application/json" } }
        );
      }

      /* Unfiltered, for working out why the board is empty:
         entries with count 0 mean claims ARE being recorded and
         the counts are missing, while nothing at all means the
         hook never ran. The filtered list cannot tell those
         apart. */
      if (url.pathname.endsWith("/leaderboard/raw")) {
        const board = (await this.storage.get("claim-leaderboard")) || {};
        return new Response(JSON.stringify(board, null, 2), {
          headers: { "Content-Type": "application/json" }
        });
      }

      if (url.pathname.endsWith("/leaderboard/list")) {
        const board = (await this.storage.get("claim-leaderboard")) || {};

        /* Sorted and filtered here rather than in the overlay:
           the page should receive what it draws, and the rule
           "two or more" belongs with the data. */
        const rank = (place) =>
          Object.values(board[place] || {})
            .filter((e) => (e.count || 0) >= 2)
            .filter((e) => !isExcludedFromBoard(e))
            .sort((a, b) => b.count - a.count || a.username.localeCompare(b.username))
            .slice(0, BOARD_SIZE);

        return new Response(
          JSON.stringify({ "1st": rank("1st"), "2nd": rank("2nd") }),
          { headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.pathname.endsWith("/alerts/log")) {
        const log = (await this.storage.get("alert-samples")) || [];
        return new Response(JSON.stringify(log), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      if (url.pathname.endsWith("/rewards/snapshot/put")) {
        const body = await request.json();
        await this.storage.put("reward-snapshot", {
          savedAt: Date.now(),
          rewards: body?.rewards || []
        });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      if (url.pathname.endsWith("/rewards/snapshot/get")) {
        const snap = await this.storage.get("reward-snapshot");
        return new Response(JSON.stringify(snap || null), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      if (url.pathname.endsWith("/state/put")) {
        const { state } = await request.json();
        await this.storage.put("oauth_state", {
          state,
          created_at: Date.now()
        });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      if (url.pathname.endsWith("/state/take")) {
        const { state } = await request.json();
        const stored = await this.storage.get("oauth_state");

        // Single use, whatever the outcome.
        await this.storage.delete("oauth_state");

        const valid =
          !!stored &&
          typeof state === "string" &&
          stored.state === state &&
          Date.now() - stored.created_at < 10 * 60 * 1000;

        return new Response(JSON.stringify({ valid }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      return new Response("VeloraTokenStore DO", { status: 200 });
    } catch (err) {
      return new Response("VeloraTokenStore error: " + err.message, {
        status: 500
      });
    }
  }
}

export async function getVeloraTokens(env) {
  const id = env.VeloraTokenStore.idFromName("velora-tokens");
  const stub = env.VeloraTokenStore.get(id);

  const res = await stub.fetch("https://do/get");
  if (!res.ok) return null;

  const json = await res.json();
  return json?.access_token ? json : null;
}

export async function putOAuthState(env, state) {
  const id = env.VeloraTokenStore.idFromName("velora-tokens");
  const stub = env.VeloraTokenStore.get(id);

  await stub.fetch("https://do/state/put", {
    method: "POST",
    body: JSON.stringify({ state })
  });
}

export async function takeOAuthState(env, state) {
  const id = env.VeloraTokenStore.idFromName("velora-tokens");
  const stub = env.VeloraTokenStore.get(id);

  const res = await stub.fetch("https://do/state/take", {
    method: "POST",
    body: JSON.stringify({ state })
  });

  if (!res.ok) return false;

  const json = await res.json();
  return json?.valid === true;
}

export async function saveVeloraTokens(env, json) {
  const id = env.VeloraTokenStore.idFromName("velora-tokens");
  const stub = env.VeloraTokenStore.get(id);

  await stub.fetch("https://do/set", {
    method: "POST",
    body: JSON.stringify(json)
  });
}

/* ---------------------------------------------------------
   Reward snapshot helpers.

   The rollback for a bulk rename. Stored server-side rather than
   handed back for someone to keep safe, because the moment it is
   needed is mid-stream after a rename went wrong — which is
   exactly when nobody wants to be hunting for a file.
--------------------------------------------------------- */
export async function saveRewardSnapshot(env, rewards) {
  const id = env.VeloraTokenStore.idFromName("velora-tokens");
  const stub = env.VeloraTokenStore.get(id);

  const res = await stub.fetch("https://do/rewards/snapshot/put", {
    method: "POST",
    body: JSON.stringify({ rewards })
  });

  return res.ok;
}

export async function getRewardSnapshot(env) {
  const id = env.VeloraTokenStore.idFromName("velora-tokens");
  const stub = env.VeloraTokenStore.get(id);

  try {
    const res = await stub.fetch("https://do/rewards/snapshot/get");
    return await res.json();
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------
   Alert sampling. Fire-and-forget: a failure to record a
   diagnostic must never affect the alert itself.
--------------------------------------------------------- */
export async function sampleAlert(env, entry) {
  try {
    const id = env.VeloraTokenStore.idFromName("velora-tokens");
    await env.VeloraTokenStore.get(id).fetch("https://do/alerts/sample", {
      method: "POST",
      body: JSON.stringify(entry)
    });
  } catch (err) {
    console.warn("[ALERTS] sample failed:", err?.message || err);
  }
}

export async function recordClaim(env, claim) {
  try {
    const id = env.VeloraTokenStore.idFromName("velora-tokens");
    await env.VeloraTokenStore.get(id).fetch("https://do/giver-claims/save", { method: "POST", body: JSON.stringify(claim) });
  } catch (err) {
    console.warn("[CLAIMS] record failed:", err?.message || err);
  }
}

export async function getClaims(env) {
  try {
    const id = env.VeloraTokenStore.idFromName("velora-tokens");
    const res = await env.VeloraTokenStore.get(id).fetch("https://do/giver-claims/list");
    const raw = await res.json();
    /* Only these fields ever leave: this answers a public URL. */
    const out = {};
    for (const place of ["1st", "2nd"]) {
      const c = raw && raw[place];
      if (c && typeof c === "object") {
        out[place] = {
          place,
          name: String(c.name || ""),
          username: String(c.username || ""),
          userId: String(c.userId || ""),
          at: Number(c.at) || 0
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export async function getAlertSamples(env) {
  try {
    const id = env.VeloraTokenStore.idFromName("velora-tokens");
    const res = await env.VeloraTokenStore.get(id).fetch("https://do/alerts/log");
    return await res.json();
  } catch {
    return [];
  }
}

/* ---------------------------------------------------------
   Claim leaderboard helpers.

   Fire-and-forget on the way in, like sampleAlert: failing to
   record a leaderboard entry must never affect the claim
   celebration itself, which is the thing on screen.
--------------------------------------------------------- */
export async function recordClaimTotal(env, entry) {
  try {
    const id = env.VeloraTokenStore.idFromName("velora-tokens");
    await env.VeloraTokenStore.get(id).fetch("https://do/leaderboard/record", {
      method: "POST",
      body: JSON.stringify(entry)
    });
  } catch (err) {
    console.warn("[LEADERBOARD] record failed:", err?.message || err);
  }
}

export async function getClaimLeaderboardRaw(env) {
  try {
    const id = env.VeloraTokenStore.idFromName("velora-tokens");
    const res = await env.VeloraTokenStore.get(id).fetch("https://do/leaderboard/raw");
    return await res.json();
  } catch {
    return {};
  }
}

export async function getClaimLeaderboard(env) {
  try {
    const id = env.VeloraTokenStore.idFromName("velora-tokens");
    const res = await env.VeloraTokenStore.get(id).fetch("https://do/leaderboard/list");
    return await res.json();
  } catch {
    return { "1st": [], "2nd": [] };
  }
}

/* ---------------------------------------------------------
   Overwrite the board with Velora's own all-time totals.
   See /leaderboard/sync — this REPLACES counts, where
   seedClaimLeaderboard adds a baseline underneath them.
--------------------------------------------------------- */
export async function syncClaimLeaderboard(env, body) {
  const id = env.VeloraTokenStore.idFromName("velora-tokens");
  const res = await env.VeloraTokenStore.get(id).fetch("https://do/leaderboard/sync", {
    method: "POST",
    body: JSON.stringify(body)
  });
  return res.json();
}

/* Seed historical claim totals. See /leaderboard/seed. */
export async function seedClaimLeaderboard(env, body) {
  const id = env.VeloraTokenStore.idFromName("velora-tokens");
  const res = await env.VeloraTokenStore.get(id).fetch("https://do/leaderboard/seed", {
    method: "POST",
    body: JSON.stringify(body)
  });
  return res.json();
}
