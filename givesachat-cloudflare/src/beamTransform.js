// givesachat-cloudflare/src/beamTransform.js

import { sanitizeHtml } from "./sanitizeNodeHTML.js";
import { applyRazoEmotes } from "./razoEmotes.js";

/* ---------------------------------------------------------
   Beam asset CDN

   Beam sends bare UUIDs for its own assets (emotes, stickers,
   avatars) rather than full URLs. Everything relayed from
   another platform — YouTube and Pilled avatars, Klipy GIFs —
   arrives as an absolute URL and is used as-is.

   Beam's CDN uses "<id>-<variant>.<ext>". The emote and avatar
   forms below are confirmed against live URLs taken from the
   Beam client:

     emotes/12ed830a-...-64.png
     avatars/b6e5786f-...-tiny.jpeg

     stickers/fcb82977-...-128.png

   Note the extension is always .png, including for animated
   stickers. The payload's formats:["apng"] describes the
   encoding, not the file extension — animated PNGs are still
   served as .png. Using "apng" there 404s every sticker.

   If Beam moves its CDN, these three functions are the only
   thing that needs changing.
--------------------------------------------------------- */
const ASSET_BASE = "https://content.beamstream.gg";

export const beamEmoteUrl = (src) =>
  `${ASSET_BASE}/emotes/${src}-64.png`;

export const beamAvatarUrl = (src) =>
  `${ASSET_BASE}/avatars/${src}-tiny.jpeg`;

export const beamStickerUrl = (src, asset = {}) => {
  const size = Array.isArray(asset.sizes) && asset.sizes.length
    ? asset.sizes[0]
    : 128;

  return `${ASSET_BASE}/stickers/${src}-${size}.png`;
};

/* ---------------------------------------------------------
   Platforms to drop from the Beam feed.

   Velora is excluded because the overlay has its own direct
   Velora pipeline — without this every Velora message would
   appear twice.

   The rest are excluded pre-emptively, on one rule: ANY
   platform we ingest directly must be filtered out of Beam.
   Beam doesn't relay Blaze, VPZONE or Arena today, but it
   aggregates platforms and adds them over time — and the day
   it adds one we already carry, every message from it would
   silently start appearing twice, mid-stream, with no code
   change on our side to explain it.

   Filtering ahead of time costs nothing and removes that
   entire failure mode. When adding a new platform to the
   overlay, add it here at the same time.
--------------------------------------------------------- */
/* VPZONE was here until Beam began relaying it. Removing it from
   this list is what switches the platform over: our own reader is
   gone, and Beam's copy is now allowed through instead. Emotes and
   badges survive the relay; avatars are refilled by BeamRoom. */
/* Blaze was here too, and it never matched a thing. Beam calls it
   "blazestream", so the duplicate walked straight past a list that
   was watching for "blaze" — see PLATFORM_ALIASES below. It is now
   deliberately absent: Beam is the Blaze source, and putting it
   back would silently switch Blaze off. */
/* ---------------------------------------------------------
   ⭐ BEAM'S NAME FOR THE PLATFORM, NOT OURS.

   "arena" sat in this list for months and never matched a
   thing: Beam calls it "arenasocial", so every Arena message
   appeared twice — once from ArenaRoom with Arena's own icon,
   once relayed with Beam's.

   That is the second time this exact trap has been sprung;
   "blaze" never matched "blazestream" either. The entries here
   must be BEAM'S spelling, which is reported by platformsSeen
   on /beam/status and is the only reliable way to know it.

   Both spellings are kept. "arena" costs nothing and covers
   Beam renaming it to the obvious string later.
--------------------------------------------------------- */
export const IGNORED_SENDER_TYPES = [
  "velora",       // direct: webhook -> ChatRoom
  "arena",        // direct: polled by ArenaRoom
  "arenasocial",  //   ...which is what Beam actually calls it
  "odysee",       // direct: Commentron socket in OdyseeRoom
  "bitchute",     // direct: Socket.IO in BitChuteRoom
  "facebook"      // direct: FacebookRoom polls the comments edge
];

/* ---------------------------------------------------------
   Facebook, and why it is still ours to poll.

   Beam does NOT relay Facebook chat — confirmed by Beam on
   Discord, 1 September 2026: they are waiting on Facebook to
   approve their API access, and Meta has come back asking for
   more information. A live Facebook test that day produced no
   facebook entry in BeamRoom's platformsSeen, which agrees.

   So this entry is not the usual "we ingest it directly, keep
   Beam's duplicate out" — there is no duplicate to keep out. It
   is here so that the day Beam IS approved and starts relaying
   Facebook, their copy does not silently start appearing
   alongside ours.

   When that day comes, this is the line to delete, the same way
   deleting "blaze" moved Blaze onto the relay. Doing so is
   worth it: our own Page token cannot see viewer identity at
   all — comments arrive with no `from` object, so every viewer
   renders as "Facebook viewer" with no avatar, and App Review
   would not have changed that (all three permissions are
   granted and it makes no difference). Beam's approval may
   carry the identity ours cannot.

   It would also retire FacebookRoom, its polling loop and its
   rate-limit adaptation — five platform rooms down to four,
   which lifts the free-tier ceiling from about 5.7 to about 7.1
   streaming hours a day.
--------------------------------------------------------- */

/* ---------------------------------------------------------
   Beam's name for a platform → ours.

   Beam relays Blaze as "blazestream". Our icons, CSS classes,
   badge artwork and username palette are all keyed on the
   string "blaze", so an unmapped label costs all four at once:
   /icons/blazestream.png 404s to the Beam icon, .blaze styling
   never applies, and colorForUsername() falls back to a
   generic palette instead of Blaze orange.

   Mapped here rather than at each of those four sites, so a
   platform is renamed in exactly one place.
--------------------------------------------------------- */
const PLATFORM_ALIASES = {
  blazestream: "blaze",

  /* ---------------------------------------------------------
     Razo, under every spelling it might arrive as.

     Beam's label for it is NOT yet confirmed — Razo is new and
     low traffic, and the room shuts down before a test message
     lands when not live. Rather than block on that, every
     plausible spelling maps to "razo".

     An alias that never matches costs nothing, and the two times
     this has been guessed at the answer was the non-obvious one:
     "blaze" was blazestream, "arena" was arenasocial. If Beam
     uses something outside this list, Razo simply keeps
     rendering as it does today and platformsSeen on
     /beam/status will name it the next time Benon is live.
  --------------------------------------------------------- */
  /* Razo and Starvios needed no entries here — the suffix
     rule below resolves every spelling either is likely to
     arrive as. Kept empty on purpose rather than filled with
     guesses: an alias list of maybes is a list nobody can
     later tell the verified entries apart in. */
};

/* ---------------------------------------------------------
   ⭐ PLATFORMS WE HAVE ARTWORK FOR.

   Mirrors public/icons/. The overlay builds its icon path as
   /icons/<platform>.png and falls back to the Beam logo when
   that 404s, so this set is the difference between a platform
   showing its own badge and showing Beam's.
--------------------------------------------------------- */
const KNOWN_PLATFORMS = new Set([
  "antislave", "arena", "beam", "bitchute", "blaze", "facebook",
  "kick", "nimotv", "odysee", "pilled", "razo", "rumble",
  "starvios", "twitch", "velora", "vpzone", "youtube"
]);

/* ---------------------------------------------------------
   ⭐ BEAM DECORATES ITS LABELS, SO UNDECORATE THEM.

   Three times now Beam's name for a platform has not been the
   platform's name, and each time it cost a debugging session:

     blazestream   should have been  blaze
     arenasocial   should have been  arena
     starvios?     still unconfirmed

   Each was previously fixed by adding a hand-written alias
   after the fact, which only ever fixes the one already found.
   The pattern is the same every time — the platform name plus
   a suffix — so this strips the suffix instead of enumerating
   the results.

   ⚠️ EXACT MATCH IS TRIED FIRST, and that ordering is
   load-bearing: "nimotv" IS the platform's name, and stripping
   "tv" from it would produce "nimo", which is nothing. Only a
   label that is NOT already known gets taken apart, and the
   result is only used if it lands on something we recognise.
   A label that strips to nothing familiar is passed through
   untouched, exactly as before.

   So Starvios now resolves whether Beam calls it starvios,
   starviostv, starvios-tv, starvios.com, starvioslive or
   starviossocial — without anyone having guessed which.
--------------------------------------------------------- */
const PLATFORM_SUFFIXES = ["tv", "live", "social", "stream", "chat", "com"];

export function normalisePlatform(senderType) {
  const raw = String(senderType || "beam").toLowerCase();

  // An explicit alias always wins.
  if (PLATFORM_ALIASES[raw]) return PLATFORM_ALIASES[raw];

  // Already correct — including names that END in a suffix.
  if (KNOWN_PLATFORMS.has(raw)) return raw;

  // Punctuation only: "razo.tv" and "razo-tv" are both razotv.
  const bare = raw.replace(/[^a-z0-9]/g, "");
  if (KNOWN_PLATFORMS.has(bare)) return bare;

  for (const suffix of PLATFORM_SUFFIXES) {
    if (bare.length > suffix.length && bare.endsWith(suffix)) {
      const stripped = bare.slice(0, -suffix.length);
      if (KNOWN_PLATFORMS.has(stripped)) return stripped;
    }
  }

  /* Unrecognised: pass through unchanged. The overlay renders
     it with the Beam icon, which is the honest answer — we do
     not have artwork for it. */
  return raw;
}

/* ---------------------------------------------------------
   Beam sends badges as objects — [{type:"owner"},{type:"vip"}] —
   while renderBlazeBadges() reads plain role strings plus a
   separate isOwner flag, because that is the shape Blaze's own
   API used.

   Confirmed from a real relayed message, not assumed:
     badges=[{"type":"owner"},{"type":"moderator"},{"type":"vip"}]

   Both shapes are accepted, since a bare string costs one
   `typeof` to support and Beam has changed payload shapes before.
--------------------------------------------------------- */
function beamBadgesToRoles(badges) {
  if (!Array.isArray(badges)) return [];

  return badges
    .map((b) => (typeof b === "string" ? b : b?.type))
    .filter((t) => typeof t === "string" && t)
    .map((t) => t.toLowerCase());
}

/* ---------------------------------------------------------
   Hosts allowed to appear in a relayed emote's src.

   Beam relays emotes as absolute urls belonging to the ORIGIN
   platform, so this list grows as Beam adds platforms. An emote
   from anywhere else renders as its name in text rather than
   loading, and says so in the log.

   supabase.co is VPZONE's emote storage — confirmed from a real
   relayed frame, not guessed.
--------------------------------------------------------- */
/* ---------------------------------------------------------
   ⭐ ggpht.com is where YouTube chat emoji actually live.

   YouTube emoji were rendering as their own names — a message
   reading literally "face-green-smiling" — which is this list
   rejecting the url and falling back to the name, exactly as
   designed. ytimg.com was in here on the assumption that it
   covered YouTube images. It does not: ytimg.com serves
   thumbnails and static assets, while chat emoji and avatars
   come from yt3.ggpht.com.

   googleusercontent.com is included alongside it because
   YouTube serves the same images from there too, and which one
   you get is not something the sender controls.

   Both are broader than the platform-specific hosts above, so
   the mismatch warning below is deliberately kept: an emote
   from anywhere unexpected still names its host in the log
   rather than being quietly allowed through.
--------------------------------------------------------- */
/* ---------------------------------------------------------
   razo.tv is here for the day Beam starts relaying Razo's
   emotes as proper { type:"emote", url } embeds.

   It does not today — Razo codes arrive as plain text and are
   substituted in the text branch by razoEmotes.js. When Beam
   catches up, those embeds will arrive from this host and would
   otherwise be rejected and rendered as their names, which is
   the bug being fixed. Allowing it now costs nothing and means
   the switchover needs no code change.
--------------------------------------------------------- */
/* ---------------------------------------------------------
   ⭐ gstatic.com IS WHERE STANDARD EMOJI LIVE.

   ggpht.com was added when YouTube's CUSTOM emoji rendered as
   their own names. It fixed those and left a second, quieter
   hole: YouTube's ordinary emoji — everything under PEOPLE,
   NATURE, FOOD, TRAVEL and the rest of the picker — are
   relayed as Noto images on fonts.gstatic.com, which this
   list rejected.

   The symptom was worse than the first one. A rejected emote
   falls back to its NAME, and these arrive without one, so
   `cleanName(...) || ""` produced an empty string: the emoji
   did not render wrongly, it vanished with no trace in the
   message at all. Only the top row of the picker worked, and
   nothing said why.

   Google-owned and serving static font and emoji assets.
--------------------------------------------------------- */
const RELAYED_EMOTE_HOST =
  /^https:\/\/(?:[a-z0-9-]+\.)*(?:supabase\.co|vpzone\.tv|beamstream\.gg|kick\.com|twitch\.tv|jtvnw\.net|ytimg\.com|ggpht\.com|googleusercontent\.com|gstatic\.com|pilled\.net|giphy\.com|tenor\.com|razo\.tv)\/[^"'<>\s]*$/i;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * senderMeta.avatarUrl arrives in three different shapes:
 *   beam            → bare UUID          → build a CDN URL
 *   youtube, pilled → absolute https URL → use as-is
 *   kick, twitch    → null               → no avatar
 */
function resolveAvatar(avatarUrl) {
  if (!avatarUrl || typeof avatarUrl !== "string") return null;
  if (/^https?:\/\//i.test(avatarUrl)) return avatarUrl;
  if (UUID_RE.test(avatarUrl)) return beamAvatarUrl(avatarUrl);
  return null;
}

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Emote and sticker names arrive wrapped in colons (":heart:").
 * Strip them so text-to-speech reads "heart" rather than
 * "colon heart colon".
 */
function cleanName(name) {
  return String(name || "").replace(/^:+|:+$/g, "").trim();
}

/* ---------------------------------------------------------
   ⭐ A pasted GIF link IS the message.

   Someone in VPZONE posted a Giphy GIF and the chat lane showed
   the raw URL instead — and read it aloud. VPZONE embeds these
   itself, so on their side it is a picture and on ours it was
   forty characters of base64.

   Two ways that happens, and this covers the text one: the link
   arrives as an ordinary string in the message rather than as an
   embed, so there is no `type: "gif"` for the branch below to
   catch. (The other way is an emote embed from a host the
   allowlist rejected — giphy.com and tenor.com are now on it.)

   Deliberately narrow. This runs AFTER sanitizeHtml, so it is
   putting an <img> into text that has already been escaped:

     - two hard-coded CDNs, nothing configurable, no wildcards
       that a subdomain could slip past
     - the path must end .gif — not "contains", ends
     - no query strings, which is where a redirect would hide
     - the URL is escaped again on the way into the attribute

   Anything failing those stays exactly as it was: a link, which
   is what it is today.
--------------------------------------------------------- */
const BARE_GIF_URL =
  /https:\/\/(?:[a-z0-9-]+\.)*(?:giphy\.com|tenor\.com)\/[^\s<>"']+\.gif\b/gi;

function embedGifUrls(html) {
  if (!html || !/giphy\.com|tenor\.com/i.test(html)) return html;

  return html.replace(BARE_GIF_URL, (url) => {
    /* alt is what TTS reads: isEmoteOnlyMessage() sees a message
       that is only this image and says "sent the gif emote",
       rather than spelling out the CDN path. */
    /* NOT .relayed-emote — that is 34px, an emote size. A GIF
       someone chose to post is a picture and gets picture
       dimensions, matching .beam-gif. */
    return `<img class="gif-embed" src="${escapeAttr(url)}" alt="gif" title="gif">`;
  });
}

/* ---------------------------------------------------------
   Quill Delta → HTML

   Beam has no text formatting, so this only needs to handle
   the embed types: emote, sticker and gif. Anything
   unrecognised is skipped rather than guessed at.
--------------------------------------------------------- */
export function deltaToHtml(ops, platform = null) {
  if (!Array.isArray(ops)) return "";

  return ops
    .map((op) => {
      const insert = op?.insert;

      // Plain text
      if (typeof insert === "string") {
        const text = embedGifUrls(sanitizeHtml(insert));

        /* ⭐ Razo emotes arrive as text, not as embeds.

           Beam relays other platforms' emotes as
           { type:"emote", url } and those are handled below.
           Razo's come through with the code still in the string
           — ":razo_shock:" — so the lane rendered the code
           itself. Substituted here, AFTER sanitising, because
           this step inserts markup the sanitiser would
           otherwise strip.

           Scoped to the razo platform so a code typed anywhere
           else stays text. */
        return platform === "razo" ? applyRazoEmotes(text) : text;
      }

      if (!insert || typeof insert !== "object") return "";

      // Custom emote — { id, src (UUID), name, type, source }
      if (insert.type === "emote" && insert.src) {
        const alt = escapeAttr(cleanName(insert.name));
        return `<img class="beam-emote" src="${escapeAttr(
          beamEmoteUrl(insert.src)
        )}" alt="${alt}">`;
      }

      /* -----------------------------------------------------
         RELAYED emote — { id, name, type, source, url }

         A platform Beam relays sends its emotes as absolute
         urls rather than Beam's own UUIDs:

           { type: "emote", name: "dealwithit", source: "vpzone",
             url: "https://….supabase.co/…/dealwithit.png" }

         These were rendering only by accident, via the
         unhandled-embed fallback at the bottom of this function
         — which worked, but logged a warning per emote and put
         an unchecked third-party url straight into a src.

         Handled properly here, behind a host allowlist. The
         class carries the source so each platform's emotes can
         be sized independently, the way vpzone-emote already is.
      ----------------------------------------------------- */
      if (insert.type === "emote" && insert.url) {
        if (!RELAYED_EMOTE_HOST.test(insert.url)) {
          console.warn(
            "[BEAM] relayed emote from an unexpected host:",
            String(insert.url).slice(0, 120)
          );

          /* ⚠️ A nameless rejected emote used to return "" and
             disappear without trace — which is how the gstatic
             emoji went missing for so long. Say so loudly
             instead: the message still renders, but the gap is
             reported rather than silent. */
          const fallback = cleanName(insert.name);

          if (!fallback) {
            console.warn(
              "[BEAM] ...and it has no name either — the emote is being DROPPED. " +
              "If this host is legitimate it needs adding to RELAYED_EMOTE_HOST."
            );
          }

          return sanitizeHtml(fallback || "");
        }

        const source = String(insert.source || "beam")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");

        const alt = escapeAttr(cleanName(insert.name));

        /* NOT beam-emote. A relayed emote belongs to the origin
           platform, and .beam-emote is 84px against VPZONE's
           34px — tagging them as Beam's would have silently
           rendered every VPZONE emote two and a half times
           bigger, because beam.css loads after styles.css.

           .relayed-emote is the shared default; the source class
           overrides it per platform, exactly as .vpzone-emote
           already does. */
        return (
          `<img class="relayed-emote ${source}-emote" ` +
          `src="${escapeAttr(insert.url)}" alt="${alt}" title="${alt}">`
        );
      }

      // Sticker — { id, name, type, asset: { src, animated, ... } }
      if (insert.type === "sticker" && insert.asset?.src) {
        const alt = escapeAttr(cleanName(insert.name));
        const url = beamStickerUrl(insert.asset.src, insert.asset);
        return `<img class="beam-sticker" src="${escapeAttr(url)}" alt="${alt}">`;
      }

      // GIF — Klipy embed, absolute URLs already
      if (insert.type === "gif") {
        const url = insert.url || insert.gifUrl || insert.previewUrl;
        if (!url || !/^https?:\/\//i.test(url)) return "";
        const alt = escapeAttr(insert.title || "gif");
        return `<img class="beam-gif" src="${escapeAttr(url)}" alt="${alt}">`;
      }

      /* -----------------------------------------------------
         Unrecognised embed.

         Relayed platforms (Kick, Twitch, YouTube) may describe
         emotes differently to Beam's own. Rather than return
         nothing — which silently deletes the entire message
         when the embed is all it contains — fall back to any
         absolute image URL on the object, then to its name.

         The warning makes the real shape visible in
         `wrangler tail` so it can be handled properly.
      ----------------------------------------------------- */
      console.warn(
        "[BEAM] unhandled insert:",
        JSON.stringify(insert).slice(0, 400)
      );

      const fallbackUrl =
        insert.url || insert.src || insert.imageUrl || insert.emoteUrl;

      if (typeof fallbackUrl === "string" && /^https?:\/\//i.test(fallbackUrl)) {
        const alt = escapeAttr(cleanName(insert.name || insert.title || ""));
        return `<img class="beam-emote" src="${escapeAttr(fallbackUrl)}" alt="${alt}">`;
      }

      const label = cleanName(insert.name || insert.title || "");
      return label ? sanitizeHtml(label) : "";
    })
    .join("");
}

/* ---------------------------------------------------------
   Beam SSE message → overlay chat payload

   The returned shape matches what the Velora pipeline already
   produces, so the overlay renders it through the same bubble,
   avatar and username path with no special casing.

   platform is set to the ORIGIN platform (twitch, kick,
   youtube, pilled, beam...) so the icon outside the bubble
   reflects where the message actually came from. `via` records
   that it was relayed through Beam, which is what tells the
   renderer to use Beam's badge artwork.
--------------------------------------------------------- */
export function transformBeamMessage(raw) {
  if (!raw || typeof raw !== "object") return null;

  const senderType = String(raw.senderType || "beam").toLowerCase();

  const platform = normalisePlatform(senderType);

  /* ---------------------------------------------------------
     ⭐ ANTISLAVE GIFS DO NOT REACH US — and that is upstream.

     Established 17 Dec 2026 while Benon was live on AntiSlave
     posting GIFs. /beam/status reported:

       platformsSeen: ["antislave"]
       lastSeen.antislave.text: "just posted a few gifs"
       messageCount: 2

     So Beam relays AntiSlave, under exactly the label
     "antislave" — its TEXT arrives and renders. The GIFs
     produced no message at all, and they were absent from
     Beam's own chat too, so Beam's AntiSlave integration does
     not carry GIF embeds.

     Nothing to build here: we can only render what is relayed.
     A probe that logged every AntiSlave message was removed
     once this was settled — it had nothing left to observe,
     because the frames in question never arrive.

     If Beam adds support, the GIFs should need no work at all:
     deltaToHtml's gif branch takes any absolute URL, and
     giphy.com and tenor.com are already in RELAYED_EMOTE_HOST.
  --------------------------------------------------------- */

  /* Checked against BOTH the raw label and the normalised one.
     Raw alone was how "arenasocial" slipped past a list that
     already contained "arena" and produced a double render;
     normalised alone could un-ignore a label that is listed
     literally. Checking both can only ever ignore more. */
  if (IGNORED_SENDER_TYPES.includes(senderType) ||
      IGNORED_SENDER_TYPES.includes(platform)) {
    return null;
  }

  const meta = raw.senderMeta || {};
  const html = deltaToHtml(raw.content?.ops, platform);

  // Nothing renderable (unknown embed type, empty message)
  if (!html.trim()) return null;

  const rawBadges = Array.isArray(meta.badges) ? meta.badges : [];

  /* ---------------------------------------------------------
     Blaze keeps its own badges even though it arrives via Beam.

     Everything else Beam relays uses Beam's badge artwork, on
     the reasoning that Beam supplies the badge data so Beam's
     icons match it. Blaze is the exception because we already
     have its real artwork — broadcaster, og, vip, mod — and the
     point of moving the pull to Beam was to keep this render,
     not to inherit Beam's crown and wrench.

     isOwner is split out of the roles list because that is what
     renderBlazeBadges() reads; Beam has no separate flag for it.
  --------------------------------------------------------- */
  const isBlaze = platform === "blaze";
  const roles = isBlaze ? beamBadgesToRoles(rawBadges) : null;

  return {
    type: "chat",
    platform,
    via: "beam",

    messageId: raw.id || null,
    username: sanitizeHtml(meta.displayName || "Unknown"),
    avatar: resolveAvatar(meta.avatarUrl),
    badges: isBlaze ? roles : rawBadges,
    ...(isBlaze && {
      isOwner: roles.includes("owner") || roles.includes("broadcaster")
    }),

    // Kept so BeamRoom can look up avatars for platforms whose
    // pictures Beam doesn't relay (Kick sends avatarUrl: null).
    profileUrl: typeof meta.profileUrl === "string" ? meta.profileUrl : null,

    html,

    timestamp: raw.createdAtMs || Date.now()
  };
}
