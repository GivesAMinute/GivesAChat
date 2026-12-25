// givesachat-cloudflare/src/veloraEmotes.js

import { getVeloraAccessToken } from "./veloraAuth.js";

const emoteDict = new Map();
let emotesLoaded = false;

const VELORA_CHANNEL_USERNAME = "GivesAMinute";

async function loadVeloraEmotes(env) {
  if (emotesLoaded) return;
  emotesLoaded = true;

  const token = await getVeloraAccessToken(env);
  if (!token) {
    console.error("[VELORA] Cannot load emotes — no access token");
    return;
  }

  try {
    const headers = {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json",
      "Accept-Encoding": "gzip, deflate, br",
      "User-Agent": "GivesAChat/CloudflareWorker",
      "Connection": "keep-alive"
    };

    /* Three sources, merged.

       /api/emotes is a distinct route from the two below and
       returns the collections available to the authenticated
       viewer (it carries isLocked / accessible / viewerTier).
       Fetching all three and merging costs one extra request
       and can only widen coverage — a code we can resolve from
       any source is better than a code rendered as raw text. */
    const [allRes, globalRes, channelRes] = await Promise.all([
      fetch("https://api.velora.tv/api/emotes", { method: "GET", headers }),
      fetch("https://api.velora.tv/api/emotes/global", { method: "GET", headers }),
      fetch(
        `https://api.velora.tv/api/emotes/channel/${VELORA_CHANNEL_USERNAME}`,
        { method: "GET", headers }
      )
    ]);

    // SAFE LOGS — these will NOT crash Cloudflare
    console.log("[VELORA] Global fetch status:", globalRes.status);
    console.log("[VELORA] Channel fetch status:", channelRes.status);

    const allJson = allRes.ok ? await allRes.json() : null;
    const globalJson = await globalRes.json();
    const channelJson = await channelRes.json();

    console.log(
      "[VELORA] Global collections:",
      Array.isArray(globalJson?.collections) ? globalJson.collections.length : "none"
    );
    console.log(
      "[VELORA] Channel collections:",
      Array.isArray(channelJson?.collections) ? channelJson.collections.length : "none"
    );

    const all = [];

    function collectFrom(json) {
      if (!json) return;

      if (!Array.isArray(json.collections)) {
        console.warn("[VELORA] No collections in response");
        return;
      }

      for (const collection of json.collections) {
        if (!Array.isArray(collection.emotes)) continue;

        for (const emote of collection.emotes) {
          const code = emote.code;
          const url =
            emote.assetVariants?.static2x ||
            emote.assetVariants?.static1x ||
            null;

          if (!code || !url) continue;
          all.push({ code, url });
        }
      }
    }

    collectFrom(allJson);
    collectFrom(globalJson);
    collectFrom(channelJson);

    for (const { code, url } of all) {
      emoteDict.set(code, url);
    }

    console.log(`[VELORA] Loaded ${emoteDict.size} emotes`);
  } catch (err) {
    console.error("[VELORA] Emote preload error:", err);
  }
}

/* ---------------------------------------------------------
   ⭐ THE SENDER'S OWN CHANNEL EMOTES.

   The three sets loaded above are all scoped to OUR token:
   they return what GivesAMinute can use. A viewer posting an
   emote from THEIR channel resolves to nothing, and the lane
   shows the raw ":code:" — which is what ELFSAR's holiday
   emote did.

   So when a message contains a code we cannot resolve, the
   sender's own channel collection is fetched and tried. That
   endpoint is public per channel, so no extra permission is
   involved.

   ⚠️ ONLY ON AN UNRESOLVED :code:-SHAPED TOKEN. Triggering on
   any unknown word would mean a network request for ordinary
   chat, every message, forever.

   Misses are cached as hard as hits: most unresolved codes
   are not emotes at all, and without that a viewer typing
   ":)" repeatedly would re-fetch their channel each time.
--------------------------------------------------------- */
const EMOTE_CODE = /^:[A-Za-z0-9_]+:$/;

const channelDicts = new Map();   // username -> { map, expires }
const CHANNEL_TTL_MS = 30 * 60 * 1000;
const CHANNEL_FAIL_TTL_MS = 5 * 60 * 1000;
const MAX_CHANNEL_DICTS = 50;

async function loadSenderEmotes(username, env) {
  const key = String(username).toLowerCase();
  const cached = channelDicts.get(key);

  if (cached && Date.now() < cached.expires) return cached.map;

  const map = new Map();
  let ok = false;

  try {
    const token = await getVeloraAccessToken(env);

    const res = await fetch(
      `https://api.velora.tv/api/emotes/channel/${encodeURIComponent(username)}`,
      {
        headers: {
          Accept: "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        signal: AbortSignal.timeout(6000)
      }
    );

    if (res.ok) {
      const json = await res.json();

      for (const collection of json?.collections || []) {
        for (const emote of collection?.emotes || []) {
          const url =
            emote.assetVariants?.static2x ||
            emote.assetVariants?.static1x ||
            null;
          if (emote.code && url) map.set(emote.code, url);
        }
      }

      ok = true;
      console.log(`[VELORA] loaded ${map.size} emotes from ${username}'s channel`);
    } else {
      console.warn(`[VELORA] ${username} emote fetch -> ${res.status}`);
    }
  } catch (err) {
    console.warn(`[VELORA] ${username} emote fetch failed:`, err?.message || err);
  }

  if (channelDicts.size >= MAX_CHANNEL_DICTS) {
    channelDicts.delete(channelDicts.keys().next().value);
  }

  channelDicts.set(key, {
    map,
    expires: Date.now() + (ok ? CHANNEL_TTL_MS : CHANNEL_FAIL_TTL_MS)
  });

  return map;
}

export async function applyVeloraEmotes(message, env, senderUsername = null) {
  if (!message) return "";

  await loadVeloraEmotes(env);

  const tokens = message.split(/(\s+)/);

  /* One pass to see whether the sender's collection is even
     worth fetching. */
  const needsSender =
    !!senderUsername &&
    tokens.some((t) => {
      const x = t.trim();
      return x && EMOTE_CODE.test(x) && !emoteDict.has(x);
    });

  const senderDict = needsSender
    ? await loadSenderEmotes(senderUsername, env)
    : null;

  const out = tokens.map((token) => {
    const trimmed = token.trim();
    if (!trimmed) return token;

    const url = emoteDict.get(trimmed) || senderDict?.get(trimmed);

    if (!url) {
      /* Still unresolved after both. Only warn on things
         plausibly meant as emotes, so ordinary chat text does
         not fill the log. */
      if (EMOTE_CODE.test(trimmed)) {
        console.warn(
          `[VELORA] unresolved emote code: ${trimmed}` +
          (senderUsername ? ` (checked ${senderUsername}'s channel)` : "")
        );
      }
      return token;
    }

    return `<img class="velora-emote" src="${url}" alt="${trimmed}" />`;
  });

  return out.join("");
}

/* ---------------------------------------------------------
   Endpoint discovery (diagnostic)

   Two known gaps, both reported live:

   BADGES — badges/velora/index.js only knows six hardcoded
   ids and silently ignores the rest, so anything from Velora's
   wider catalog never renders. pride-month-2026 is hardcoded
   with a CDN url, which tells us catalog badges live at
   assets.velora.tv/badges/catalog/<id>/static-<uuid>.png —
   and that uuid can't be derived, so a catalog endpoint is
   needed.

   EMOTES — RESOLVED. Three sets are loaded (/api/emotes,
   /api/emotes/global and our own channel), and a code none of
   them know now triggers a lookup of the SENDER's channel —
   see loadSenderEmotes. ELFSAR's holiday emote rendering as
   ":code:" was what this gap looked like in practice.

   ⚠️ probeVeloraEndpoints below is NOT exposed anywhere. The
   comment used to say /velora/probe; no such route exists in
   index.js. Left in place because the badge question above is
   still open and it is the tool for answering it — but it has
   to be wired to a route before it can be called.
--------------------------------------------------------- */
const VELORA_PROBE_PATHS = [
  "/api/emotes",
  "/api/emotes/all",
  "/api/emotes/catalog",
  "/api/emotes/global",
  `/api/emotes/channel/${VELORA_CHANNEL_USERNAME}`,
  "/api/badges",
  "/api/badges/catalog",
  "/api/badges/global",

  // control — must not exist
  "/api/zzz-control-does-not-exist"
];

export async function probeVeloraEndpoints(env, extraPath = null) {
  const token = await getVeloraAccessToken(env);
  if (!token) return [{ error: "no Velora access token stored" }];

  const paths = extraPath ? [extraPath, ...VELORA_PROBE_PATHS] : VELORA_PROBE_PATHS;
  const results = [];

  for (const path of paths) {
    try {
      const res = await fetch(`https://api.velora.tv${path}`, {
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/json"
        }
      });

      const body = await res.text();

      results.push({
        path,
        status: res.status,
        // Enough to see the shape without dumping a full catalog
        body: body.slice(0, 600)
      });
    } catch (err) {
      results.push({ path, error: String(err?.message || err) });
    }
  }

  return results;
}
