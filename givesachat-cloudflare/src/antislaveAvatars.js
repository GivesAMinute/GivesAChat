// givesachat-cloudflare/src/antislaveAvatars.js

/* ---------------------------------------------------------
   AntiSlave avatars for Beam-relayed messages

   Same gap as VPZONE and Kick: Beam relays AntiSlave chat but
   senderMeta.avatarUrl is null, because AntiSlave's own chat
   does not show avatars at all — so there is nothing for Beam
   to pass along. The pictures exist on their profiles; they
   are simply not in the chat payload.

   So the worker looks them up, exactly as vpzoneAvatars.js
   does, and caches per user.

   ⚠️ THE URL CANNOT BE BUILT FROM A USERNAME. A profile
   picture lives at

     https://api.antislave.com/storage/v1/object/public/
       profile-media/<user-uuid>/<file-uuid>.webp

   Two opaque UUIDs, and Beam gives us only a display name.
   Supabase's public bucket cannot be listed or searched, so a
   lookup against their REST API is the only route. Found by
   inspecting their site:

     GET /rest/v1/profiles?select=id&username=eq.<name>

   which is PostgREST, and needs the anon key as a header.
--------------------------------------------------------- */

const API_BASE = "https://api.antislave.com/rest/v1";

const STORAGE_BASE =
  "https://api.antislave.com/storage/v1/object/public/profile-media";

/* Goes straight onto an <img src>, so the host is checked
   rather than trusted — the same rule every other relayed
   asset follows. */
const SAFE_ASSET = /^https:\/\/[a-z0-9.-]*\.?antislave\.com\//i;

const AVATAR_TTL_MS = 6 * 60 * 60 * 1000;   // 6h for a hit
const AVATAR_FAIL_TTL_MS = 10 * 60 * 1000;  // 10m for a miss
const MAX_AVATARS = 500;

/* ---------------------------------------------------------
   ⭐ CONFIRMED from a real row on 17 Dec 2026: the column is
   avatar_url, and it holds a FULL url rather than a bucket
   path:

     "avatar_url": "https://api.antislave.com/storage/v1/
        object/public/profile-media/<user>/<file>.webp"

   This was a list of seven guesses until that row came back.
   Narrowed to the one that exists — a fallback chain over
   columns that do not exist is just noise once the answer is
   known, and it would quietly mask a rename.
--------------------------------------------------------- */
const AVATAR_COLUMNS = ["avatar_url"];

function safeAsset(url) {
  return typeof url === "string" && SAFE_ASSET.test(url) ? url : null;
}

/**
 * A stored value may be a full URL or just the path inside the
 * bucket ("<user-uuid>/<file-uuid>.webp"). Both are handled —
 * which it is cannot be known until a real row is seen.
 */
export function antislaveAvatarUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;

  const v = value.trim();

  if (/^https?:\/\//i.test(v)) return safeAsset(v);

  /* A bare path. Leading slashes stripped so the join cannot
     produce a double slash, which some CDNs 404 on. */
  return `${STORAGE_BASE}/${v.replace(/^\/+/, "")}`;
}

export function pickAvatarFromRow(row) {
  if (!row || typeof row !== "object") return null;

  for (const col of AVATAR_COLUMNS) {
    const url = antislaveAvatarUrl(row[col]);
    if (url) return url;
  }

  return null;
}

async function fetchProfile(username, env) {
  const key = env?.ANTISLAVE_API_KEY;
  if (!key) return { error: "no ANTISLAVE_API_KEY" };

  /* ⭐ ilike, not eq.

     PostgREST's eq is case-SENSITIVE, and the name Beam relays
     is a display name whose casing need not match the stored
     username — "GivesAMinute" against "givesaminute" would
     simply return nothing, which is indistinguishable from
     "no such user". ilike with no wildcards is a
     case-insensitive exact match.

     Encoded because a username is third-party text going into
     a query string. */
  /* ⭐ Only the two columns we use, NOT select=*.

     Their profiles table has 41 columns including bio, social
     links, donate and support urls — a person's biography and
     contact details, fetched for every chatter and sitting in
     worker memory, to draw a 40px picture. Asking for the two
     fields we need is both less data over the wire and the
     right default for someone else's personal information. */
  const url =
    `${API_BASE}/profiles?select=username,avatar_url&username=ilike.` +
    encodeURIComponent(username);

  const res = await fetch(url, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(6000)
  });

  if (!res.ok) {
    return { error: `profiles -> ${res.status}` };
  }

  const rows = await res.json();
  if (!Array.isArray(rows) || !rows.length) return { row: null };

  return { row: rows[0] };
}

let warnedNoKey = false;

/**
 * Resolve an AntiSlave avatar by username, with an LRU-ish cache.
 *
 * Degrades rather than breaking: no key, no match or a failed
 * request all return null and the message renders without a
 * picture — which is the current behaviour anyway.
 *
 * @param {string} username
 * @param {Map}    cache     owned by the caller, survives per-object
 * @param {object} env
 * @returns {Promise<string|null>}
 */
export async function resolveAntislaveAvatar(username, cache, env) {
  if (!username || typeof username !== "string") return null;

  if (!env?.ANTISLAVE_API_KEY) {
    if (!warnedNoKey) {
      warnedNoKey = true;
      console.warn(
        "[ANTISLAVE] no ANTISLAVE_API_KEY — avatars disabled. " +
        "Set it with: npx wrangler secret put ANTISLAVE_API_KEY"
      );
    }
    return null;
  }

  const name = username.trim();
  const cached = cache?.get(name.toLowerCase());

  if (cached && Date.now() < cached.expires) return cached.url;

  let url = null;

  try {
    const { row, error } = await fetchProfile(name, env);

    if (error) {
      console.warn(`[ANTISLAVE] avatar lookup for ${name}: ${error}`);
    } else {
      url = pickAvatarFromRow(row);

      /* A row with no recognised avatar column is the case the
         AVATAR_COLUMNS guess exists for — worth saying out
         loud once per user rather than failing silently. */
      if (row && !url) {
        console.warn(
          `[ANTISLAVE] profile found for ${name} but no avatar column matched; ` +
          `columns: ${Object.keys(row).join(",")}`
        );
      }
    }
  } catch (err) {
    console.warn(`[ANTISLAVE] avatar lookup threw for ${name}:`, err?.message || err);
  }

  if (cache) {
    /* A miss is cached too, briefly — otherwise a chatter with
       no profile picture triggers a request on every single
       message they send. */
    if (cache.size >= MAX_AVATARS) {
      cache.delete(cache.keys().next().value);
    }

    cache.set(name.toLowerCase(), {
      url,
      expires: Date.now() + (url ? AVATAR_TTL_MS : AVATAR_FAIL_TTL_MS)
    });
  }

  return url;
}
