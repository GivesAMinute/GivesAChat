import { sanitizeHtml } from "./sanitizeNodeHTML.js";
import { applyVeloraEmotes } from "./veloraEmotes.js";
import { resolveVeloraBadges, resolveSubscriptionBadge } from "./veloraBadges.js";

/* ---------------------------------------------------------
   Is this message from a bot?

   Velora documents it for the chat socket: "User IDs starting
   with bot:, streamerbot: or devapp: carry isBot: true". The
   webhook payload is a different shape, so both the flag and
   the id prefix are checked.
--------------------------------------------------------- */
const BOT_ID_PREFIXES = ["bot:", "streamerbot:", "devapp:"];

function isVeloraBot(data = {}) {
  const user = data.user || data.sender || {};

  if (data.isBot === true || user.isBot === true) return true;

  const id = String(user.id ?? data.userId ?? data.senderId ?? "").toLowerCase();
  return BOT_ID_PREFIXES.some((p) => id.startsWith(p));
}

/* ---------------------------------------------------------
   1st / 2nd GIVER claim rewards.

   Kept in sync with CLAIM_REWARDS in
   public/overlay/popups/modules/claimAlerts.js — if the
   rewards are ever recreated in Velora their IDs change, and
   both lists need the new values. The title match is the
   safety net for exactly that case.
--------------------------------------------------------- */
export const CLAIM_REWARD_IDS = [
  "58dd6d31-8df9-43a5-8f45-7015be44eaa2",   // First (1st)
  "f49bd3f1-ae87-4359-b15b-7c28857d036f"    // Second (2nd)
];

/* ---------------------------------------------------------
   ⭐ READS BOTH PAYLOAD SHAPES, BECAUSE VELORA SENDS BOTH.

   channel.channel_points_redemption carries rewardId and
   rewardTitle. pointsCelebration carries itemId and itemName for
   the same redemption.

   This used to check only the first pair, so a claim arriving as
   a pointsCelebration sailed past and rendered in the chat lane —
   as a bare "Reward" card with no title, since rewardName was
   reading data.itemName through the other branch's field names.

   The popups overlay had excluded claims correctly all along,
   which is what made this hard to see: the card came from the
   worker, not from the overlay everyone was looking at.
--------------------------------------------------------- */
function isClaimReward(data = {}) {
  /* ---------------------------------------------------------
     ⭐ THE REAL PAYLOAD IS NESTED. Captured from a live raid and
     a live claim, not from a test alert:

       data.reward.id    "f49bd3f1-…"   <- Second (2nd)
       data.reward.name  null            <- always null here
       data.user.displayName

     Every previous version of this checked data.rewardId, then
     data.itemId, then their title equivalents. None of those
     exist on the wire, so a claim was NEVER excluded and landed
     in the chat lane as a bare "Reward" card every single time.

     Three guesses came from Velora's TEST alert, which carries a
     completely different, flat shape. The test was never a
     smaller version of the real thing.

     The flat names are kept as fallbacks: the Socket.IO feed the
     popups overlay listens to does use them, and this function is
     the shared answer to "is this a claim".
  --------------------------------------------------------- */
  return claimPlace(data) !== null;
}

/* ---------------------------------------------------------
   ⭐ THE CARD TEMPLATE, NOT THE TITLE.

   The title fallback used to be a bare word match:

     /\b(first|1st|second|2nd)\b/i

   which hijacked every reward whose NAME happened to contain
   one of those words. "I Loved The Second One Too" — a Trump
   soundboard clip — was classified as the 2nd-GIVER claim and
   played the balloons celebration instead of its own alert.
   Any reward mentioning first or second did the same.

   A word in a name was never evidence of anything. These two
   signals are:

   1. The card TEMPLATE. Velora sends claim cards with their
      placeholders unsubstituted, and {place}/{times} are
      specific to claim rewards — Velora's own editor requires
      all three placeholders on a claim card and offers them
      nowhere else. The same template also states the place in
      words ("{username} was the 2nd GIVER to this stream!"),
      so it identifies the claim AND which one.

   2. The title SUFFIX. Velora appends "(1st)" or "(2nd)" to a
      claim reward's title automatically, so requiring the
      parentheses matches the real thing while rejecting a name
      that merely contains the word.

   Ids still come first and are still exact. This is the safety
   net for the one case it was written for — the rewards being
   recreated with new ids — without catching everything else.
--------------------------------------------------------- */
function claimCardText(data = {}) {
  const card = data.reward?.cardDesign || data.cardDesign || {};

  return [card.textLine1?.content, card.textLine2?.content]
    .filter(Boolean)
    .join(" ");
}

function placeFromCard(data = {}) {
  const text = claimCardText(data);

  /* No claim placeholders means this is not a claim card,
     whatever else it says. */
  if (!/\{place\}|\{times\}/i.test(text)) return null;

  if (/\b1st\b/i.test(text)) return "1st";
  if (/\b2nd\b/i.test(text)) return "2nd";

  return null;
}

/* The auto-appended place suffix, e.g. "Second (2nd)". */
const TITLE_PLACE = /\((1st|2nd)\)/i;

/* ---------------------------------------------------------
   Which place was claimed — "1st" or "2nd", or null.

   Id first, title second, for the same reason isClaimReward
   checks both: ids are exact but change if a reward is ever
   recreated in Velora, and the title is the safety net.
--------------------------------------------------------- */
function claimPlace(data = {}) {
  /* ---------------------------------------------------------
     ⭐ builtInType FIRST — Velora's own answer.

     Sage shipped this alongside the counts fix: the redemption
     now says `first` or `second` outright for the built-in
     rewards. It is what {Place} resolves from, so it is the
     same source Velora's own cards use, and it beats everything
     below it: ids break when a reward is recreated, card
     templates break when the wording is edited, and the title
     suffix is a regex over a name a human can change.

     It was null on every payload we captured before the fix,
     which is why all of that machinery exists. It stays as the
     fallback chain rather than being deleted — a null here
     costs one extra comparison, and being wrong about a claim
     hijacks a celebration that can only happen once.
  --------------------------------------------------------- */
  const builtIn = String(
    data.builtInType || data.reward?.builtInType || ""
  ).trim().toLowerCase();

  if (builtIn === "first") return "1st";
  if (builtIn === "second") return "2nd";

  const id = data.reward?.id || data.rewardId || data.itemId;

  if (id === CLAIM_REWARD_IDS[0]) return "1st";
  if (id === CLAIM_REWARD_IDS[1]) return "2nd";

  /* Card template before title: it is the signal that survives
     a reward being recreated AND renamed. */
  const fromCard = placeFromCard(data);
  if (fromCard) return fromCard;

  const title = String(
    data.reward?.name || data.rewardTitle || data.itemName || ""
  );

  const suffix = title.match(TITLE_PLACE);
  if (suffix) return suffix[1].toLowerCase();

  /* ⚠️ Deliberately NOT falling back to a bare word match on the
     title. That is what made "I Loved The Second One Too" play
     the balloons. An unrecognised reward renders as an ordinary
     reward, which is correct and recoverable; a misidentified
     one hijacks a celebration that can only happen once. */
  return null;
}

/* ---------------------------------------------------------
   ⭐ A claim, as a card for the CHAT LANE.

   The popups overlay owns the celebration — card, sound,
   confetti, balloons — and none of that changes. But the popups
   overlay is not always open: during an IRL stream the chat lane
   is the only thing on screen, and a claim happening there was
   completely invisible.

   So the lane gets the card too, and only the card. Deliberately
   NOT included: customSoundUrl, and anything that would start an
   effect. Sound stays with the popups so a claim cannot play
   twice when both overlays are open.

   Built as a velora_system alert rather than a reward card
   because that is already the lane's format for "something
   happened on the stream" — follows, subs, raids and Volts all
   render through it, and the popups' own claim card was
   explicitly modelled on it (see claimAlerts.js). Matching it
   means no new card design and no new stylesheet.

   ⭐ ONLY the redemption branch calls this. Velora emits a
   pointsCelebration for the same claim, and that branch used to
   build the card as well — which is what made the count wrong.
   ChatRoom.isDuplicateAlert() keeps whichever copy arrives
   FIRST, and pointsCelebration is the legacy event, absent from
   Velora's documentation and carrying no counts.lifetime. When
   it won the race the card showed 1 and the redemption's real
   figure was discarded a beat later as a duplicate.
--------------------------------------------------------- */
function claimLaneCard(data = {}) {
  const place = claimPlace(data);

  const displayName =
    data.user?.displayName || data.user?.username ||
    data.displayName || data.username || null;

  /* No name means the card would read "Someone was 1st to the
     stream!", which tells the streamer nothing they can act on.
     ChatRoom drops nameless alerts anyway; returning null here
     says so at the point the decision belongs. */
  if (!displayName) return null;

  const where = place ? `${place} to the stream` : "a claim";

  /* One line per claim, and now the fastest way to confirm the
     count arrived. If this shows counts={"lifetime":17} while the
     card still reads 1, the loss is downstream of here rather
     than in the payload. */
  console.log(
    `[CLAIM] place=${place} user=${JSON.stringify(displayName)} ` +
    `counts=${JSON.stringify(data.counts ?? null)} ` +
    `builtInType=${JSON.stringify(data.reward?.builtInType ?? data.builtInType ?? null)} ` +
    `line2template=${JSON.stringify(
      (data.reward?.cardDesign || data.cardDesign)?.textLine2?.content ?? null
    )}`
  );

  return {
    type: "velora_system",
    event: "channel.stream_alert",
    platform: "velora",
    data: {
      alertType: "claim",
      place,
      displayName,
      username: data.user?.username || data.username || null,
      avatarUrl: data.user?.avatarUrl || data.avatarUrl || null,

      /* Fallback only. The overlay renders cardDesign.textLine1
         when it is present, which is the creator's own wording. */
      message: `${displayName} was ${where}!`,

      /* ---------------------------------------------------
         ⭐ WHAT {Times} AND {Place} RESOLVE FROM.

         Velora's card-variables documentation is explicit:

           {Times} -> counts.lifetime  — "the number of fulfilled
             redemptions of THIS reward by THIS viewer, all time,
             including the one being delivered"
           {Place} -> builtInType      — "first" | "second"

         and it names channel.channel_points_redemption as the
         event carrying both.
      --------------------------------------------------- */
      counts:
        data.counts || data.reward?.counts || data.user?.counts || null,

      /* Velora documents these FLAT on the redemption event:

           "counts": { "lifetime": 9 },
           "builtInType": null            // "first" | "second"

         The payloads we capture are nested (data.user, data.reward),
         so both shapes are read. Absent stays null and the shared
         module renders 1, which is Velora's own documented reading:
         "If it is absent, render 1: the redemption in front of you
         is at least the first one." */
      times:
        data.counts?.lifetime ??
        data.reward?.counts?.lifetime ??
        data.user?.counts?.lifetime ??
        data.templateData?.times ??
        null,
      /* {Place} resolves from builtInType — Velora's own answer,
         authoritative over our reward-id match. Flat first, per
         the documented payload. */
      builtInType: data.builtInType || data.reward?.builtInType || null,
      cardDesign: data.reward?.cardDesign || data.cardDesign || null,
      rewardTitle: data.reward?.name || data.rewardTitle || null,

      // The popups play the sound. The lane must not.
      customSoundUrl: null
    }
  };
}

/**
 * Velora WebSocket Chat Transformer
 */
export async function transformVeloraChatMessage(msg, env) {
  try {
    if (!msg) return null;

    const rawMessage =
      msg.message ||
      msg.html ||
      msg.text ||
      "";

    /* ⭐ The SENDER's username, so an emote from their own
       channel can be resolved — see loadSenderEmotes. The
       username (the slug), not the display name: that is what
       /api/emotes/channel/<name> expects. */
    const htmlMessage = sanitizeHtml(
      await applyVeloraEmotes(rawMessage, env, msg.username || msg.displayName || null)
    );

    const effect =
      msg.messageEffects?.effect ||
      msg.messageEffects?.name ||
      msg.effect ||
      null;

    const effectColor =
      msg.messageEffects?.color ||
      msg.effectColor ||
      null;

    return {
      type: "chat",
      platform: "velora",

      messageId: msg.messageId || msg.id || null,
      username: msg.username || msg.displayName || "Unknown",
      avatar: msg.avatar || msg.avatarUrl || null,

      badges: Array.isArray(msg.badges) ? msg.badges : [],

      /* Resolved here rather than in the overlay: the channel's
         badge set is one fetch, cached for an hour, and the
         browser should never have to look anything up to render
         a message. */
      subscriptionBadge: await resolveSubscriptionBadge(msg, env),

      // Catalog badges (events etc.) resolved to asset urls. Role
      // badges are excluded — the overlay has its own artwork.
      catalogBadges: await resolveVeloraBadges(msg.badges, env),

      html: htmlMessage,

      isModerator: msg.isModerator || msg.isMod || false,
      isMod: msg.isModerator || msg.isMod || false,
      isVip: msg.isVip || false,

      /* isSub is what the docs actually document; isSubscriber
         was the only field read before, so this was always
         false. Both are accepted. */
      isSubscriber: msg.isSub || msg.isSubscriber || false,
      subTier: msg.subTier ?? null,
      subscriberMonths: msg.subMonths || msg.subscriberMonths || 0,

      color: msg.color || msg.accentColor || null,

      effect,
      effectColor
    };
  } catch (err) {
    console.error("[VELORA] transformVeloraChatMessage error:", err);
    return null;
  }
}

/**
 * Velora Webhook Event Transformer
 */
export async function transformVeloraEvent(event, payload, env) {
  try {
    if (!payload || !payload.data) return null;

    const data = payload.data;
    const user = data.user || {};

    // ⭐ CHAT
    if (event === "chat.message") {
      const rawMessage =
        data.message ||
        data.html ||
        data.text ||
        "";

      /* Sender's own channel emotes — see loadSenderEmotes.
         Username, not display name. */
      /* ⭐ Same rule as the badges below: emote substitution is a
         decoration over text we already have. If it fails, the
         message still goes out — as its plain text, escaped —
         rather than being lost to a failed lookup. */
      let htmlMessage;

      try {
        htmlMessage = sanitizeHtml(
          await applyVeloraEmotes(
            rawMessage,
            env,
            data.username || data.user?.username || null
          )
        );
      } catch (err) {
        console.warn("[VELORA] emote substitution failed:", err?.message || err);
        htmlMessage = sanitizeHtml(String(rawMessage));
      }

      const effect =
        data.messageEffects?.effect ||
        data.messageEffects?.name ||
        data.effect ||
        null;

      const effectColor =
        data.messageEffects?.color ||
        data.effectColor ||
        null;

      return {
        type: "chat",
        platform: "velora",

        /* ⭐ Bot flag on the WEBHOOK path too.

           veloraSocketTransform has always set this; this one
           never did, so a bot message arriving by webhook
           reached the overlay looking like a person — which
           is why suppressing bot emote floats appeared to do
           nothing. Same rule as the socket: the documented
           isBot, or an id carrying one of Velora's bot
           prefixes. */
        isBot: isVeloraBot(data),
        messageId: data.messageId || data.id || null,
        username: data.displayName || data.username || null,
        avatar: data.avatarUrl || user.avatar || null,

        badges: Array.isArray(data.badges) ? data.badges : [],

        /* ---------------------------------------------------------
           ⭐ DECORATION MUST NOT BE ABLE TO DELETE A MESSAGE.

           These two were awaited bare. Both call Velora, and
           anything either of them threw — an expired token, a 500,
           a timeout, a shape that changed upstream — fell through
           to the outer catch, which returns null, and a null is
           dropped with nothing logged downstream.

           The failure mode that produces: every chat message
           vanishes while channel point redemptions keep working
           perfectly, because the redemption path never asks for a
           badge. Which is exactly what happened mid-stream.

           So each resolves on its own and a failure costs only the
           badge. A message with no badge is a cosmetic loss; a
           message that never arrives is the chat being down.
        --------------------------------------------------------- */
        subscriptionBadge: await resolveSubscriptionBadge(data, env)
          .catch((err) => {
            console.warn("[VELORA] sub badge failed:", err?.message || err);
            return null;
          }),

        // Catalog badges (events etc.) resolved to asset urls. Role
        // badges are excluded — the overlay has its own artwork.
        catalogBadges: await resolveVeloraBadges(data.badges, env)
          .catch((err) => {
            console.warn("[VELORA] catalog badges failed:", err?.message || err);
            return [];
          }),

        html: htmlMessage,

        isModerator: data.isModerator || data.isMod || user.roles?.mod || false,
        isMod: data.isModerator || data.isMod || user.roles?.mod || false,
        isVip: data.isVip || user.roles?.vip || false,
        isSubscriber:
          data.isSub || data.isSubscriber || user.roles?.subscriber || false,
        subTier: data.subTier ?? null,
        subscriberMonths:
          data.subMonths || data.subscriberMonths || user.subscriberMonths || 0,

        color: data.color || user.color || null,

        effect,
        effectColor
      };
    }

    // ⭐ REWARD: channel points
    if (event === "channel.channel_points_redemption") {
      /* -----------------------------------------------------
         1st / 2nd GIVER claims never render as a REWARD card.
         That was the bare "Reward" card with Velora's
         {username}/{times}/{place} placeholders unsubstituted.

         They now render as a stream-alert card instead, so the
         lane shows a claim when the popups overlay is closed —
         see claimLaneCard(). The popups are untouched.
      ----------------------------------------------------- */
      if (isClaimReward(data)) return claimLaneCard(data);

      /* Nested first, flat as fallback — see isClaimReward. Note
         reward.name arrives as null on every redemption observed,
         so this card frequently has no title through this path.
         The overlay's own relay carries the real name, and the
         chat lane refuses to render a nameless reward. */
      return {
        type: "reward",
        platform: "velora",
        redemptionId: data.redemptionId,
        rewardName: data.reward?.name || data.rewardTitle || null,
        rewardCost: data.reward?.cost ?? data.rewardCost ?? null,
        rewardId: data.reward?.id || data.rewardId || null,
        username:
          data.user?.displayName || data.user?.username ||
          data.displayName || data.username || null,
        avatar: data.user?.avatarUrl || data.avatarUrl || null,
        userInput: data.userMessage || data.userInput || null,
        redeemedAt: data.redeemedAt || null,
        rewardIcon: data.rewardIcon || null,
        rewardColor: data.rewardColor || null,
        cardDesign: data.reward?.cardDesign || data.cardDesign || null
      };
    }

    // ⭐ REWARD: points celebration
    if (event === "pointsCelebration") {
      /* ---------------------------------------------------
         ⭐ SUPPRESS HERE, DO NOT EMIT HERE.

         Velora sends BOTH events for one claim, and this branch
         used to build the card too, on the reasoning that either
         event should be able to carry it. That is what made the
         count wrong.

         ChatRoom.isDuplicateAlert() keeps whichever copy lands
         FIRST and discards the other. pointsCelebration is the
         legacy event and is not in Velora's documentation at
         all; channel.channel_points_redemption is the one
         documented to carry counts.lifetime and builtInType. So
         when the countless copy arrived first it took the slot,
         and the redemption's real "17 times" was thrown away a
         beat later as a duplicate — the card showed 1.

         Same shape as the raid bug: two routes disagreeing, and
         the wrong one winning a race.

         Claims are still suppressed as REWARD cards here, which
         is what this branch was originally for. */
      if (isClaimReward(data)) return null;

      const cd = data.cardDesign || {};
      const bg = cd.background || {};
      const iconCfg = cd.icon || {};

      const gradientColors =
        Array.isArray(bg.colors) && bg.colors.length
          ? bg.colors
          : [bg.color || "#ff0055", "#0066ff"];

      const rewardIcon =
        iconCfg.customIconUrl ||
        iconCfg.emoteUrl ||
        data.itemIconUrl ||
        null;

      return {
        type: "reward",
        platform: "velora",
        redemptionId: data.id,
        rewardName: data.itemName,
        rewardCost: data.cost,
        rewardId: data.itemId,
        username: data.displayName || data.username,
        avatar: data.avatarUrl || null,
        userInput: data.message || null,
        redeemedAt: data.createdAt || null,
        rewardIcon,
        rewardColor: gradientColors[0],
        cardDesign: data.cardDesign || null
      };
    }

    /* ---------------------------------------------------------
       ⭐ PAID STICKERS — channel.sticker_placed

       A viewer spends Volts to put a sticker on the stream.
       Dale-Bold sent "GivesAMinuteTrippy" for 25V and nothing
       happened, because this event was never handled: it is
       not channel.volts, it fell through to [VELORA UNMAPPED],
       and the worker relayed nothing.

       Payload confirmed from Velora's own event catalogue
       rather than guessed — the entry is collapsed on the
       docs page and had to be opened to read it:

         sender   { username, displayName, avatarUrl }
         sticker  { name, assetUrl, soundUrl, type,
                    isEmote, emoteCode, hasEmbeddedAudio }
         placement { position, x, y, size }   x/y are PERCENT
         displayDuration  seconds
         volts

       ⚠️ VELORA SAYS WHERE AND FOR HOW LONG. The placement and
       duration are the viewer's purchase, not decoration we
       get to choose, so they are passed straight through and
       the overlay honours them.
    --------------------------------------------------------- */
    if (event === "channel.sticker_placed") {
      const sticker = data.sticker || {};
      const sender = data.sender || data.user || {};
      const placement = data.placement || {};

      /* Nothing to draw without artwork. */
      if (!sticker.assetUrl) {
        console.warn("[VELORA] sticker_placed with no assetUrl — ignored");
        return null;
      }

      return {
        type: "velora_sticker",
        platform: "velora",
        data: {
          name: sticker.name || "sticker",
          assetUrl: sticker.assetUrl,

          /* hasEmbeddedAudio means the asset plays its own
             sound; playing soundUrl as well would double it. */
          soundUrl: sticker.hasEmbeddedAudio ? null : (sticker.soundUrl || null),

          displayName: sender.displayName || sender.username || null,
          avatarUrl: sender.avatarUrl || null,

          x: Number.isFinite(Number(placement.x)) ? Number(placement.x) : 50,
          y: Number.isFinite(Number(placement.y)) ? Number(placement.y) : 50,
          size: placement.size || "medium",

          /* Capped: this sits on the stream, and a malformed
             or very large value should not park artwork on
             the frame indefinitely. */
          seconds: Math.min(60, Math.max(2, Number(data.displayDuration) || 6)),

          volts: Number(data.volts) || 0
        }
      };
    }

    // ⭐ STREAM ALERTS — FIXED (restores stripped‑back chat card)
    const alertEvents = [
      "channel.follow",
      "channel.subscribe",
      "channel.subscription.gift",
      "channel.volts",
      "channel.raid",
      "channel.stream_alert"
    ];

    if (alertEvents.includes(event)) {
      return {
        type: "velora_system",
        event: "channel.stream_alert",
        platform: "velora",
        data: {
          alertType:
            data.alertType ||
            data.type ||
            event.replace("channel.", ""),

          /* ⭐ channel.raid puts the raider in data.raider and the
             count in data.viewerCount. Neither displayName nor
             viewers exists at the top level, which is why every
             raid rendered as "Someone raided!" — the name was
             never missing, we were reading the wrong place.

             ⭐ fromDisplayName / fromUsername added on Cory's word
             that raids are now flat:

               data.fromUsername, data.fromDisplayName,
               data.viewerCount

             That is a FIFTH naming convention for the same person
             across Velora's payloads, and the popups overlay has
             read it off the socket for a while — the worker never
             did. Had the webhook switched to it, every raid would
             have gone nameless here and been dropped by
             ChatRoom's nameless-alert rule, so the lane would show
             nothing at all rather than "Someone raided!".

             Added rather than swapped. data.raider is the shape
             captured from two real raids, so it keeps priority;
             this is a fallback beneath it. Both shapes work, and
             whichever Velora actually sends, the name resolves. */
          displayName:
            data.raider?.displayName || data.raider?.username ||
            data.user?.displayName || data.user?.username ||
            data.fromDisplayName || data.fromUsername ||
            data.displayName || data.username || null,
          username:
            data.raider?.username || data.raider?.displayName ||
            data.user?.username || data.user?.displayName ||
            data.fromUsername || data.fromDisplayName ||
            data.username || data.displayName || null,

          avatar: data.raider?.avatarUrl || data.user?.avatarUrl || null,

          count: data.count || data.amount || data.total || null,
          viewers: data.viewerCount ?? data.viewers ?? null,

          /* ---------------------------------------------------
             ⭐ Volts, under its own name.

             `count` above is a shared bucket for "how many" across
             follows, gifts and Volts, and the lane read the wrong
             one out of it — a real 120 rendered as 0. Carrying the
             amount as `volts` as well means the Volts card has a
             field that means only one thing, and cannot be lost to
             a naming collision with gift counts.

             `count` is left exactly as it was: the gift branch
             depends on it.

             templateData is included because stream_alert carries
             its numbers there while the typed events carry them
             flat, and a Volts send can arrive as either.
          --------------------------------------------------- */
          /* data.amount first, and no longer a guess: Cory
             confirmed channel.volts carries the amount flat as
             data.amount, alongside data.username, data.displayName
             and data.message. Nothing nested.

             He also found why the 120 showed as 0 — channel.volts
             was only firing for "quick celebration" sends and not
             for custom amounts, so no amount ever reached us. The
             card we DID see came from the stream_alert copy, which
             carries the name but not the number.

             The other names stay as fallbacks. They cost one ??
             each and this event has now changed shape twice. */
          volts:
            data.amount ??
            data.volts ??
            data.voltsAmount ??
            data.total ??
            data.templateData?.amount ??
            data.count ??
            null,

          message: data.message || null,
          customSoundUrl: data.customSoundUrl || null
        }
      };
    }

    return null;
  } catch (err) {
    /* ⭐ Name the event, not just the error.

       This logged the error alone, so "chat has stopped" and
       "one raid payload was malformed" read identically — and a
       dropped chat.message left no trace of having been a chat
       message at all. The event type is the first thing worth
       knowing when something stops arriving. */
    console.error(`[VELORA] transformVeloraEvent error on ${event}:`, err);
    return null;
  }
}

/**
 * ⭐ Beam Event Transformer (updated to feed overlay html)
 */
export function transformBeamEvent(raw) {
  const text = raw?.contents?.text || "";

  return {
    type: "chat",
    platform: "beam",

    username: raw?.sender?.name || "Unknown",
    avatar: raw?.sender?.avatar || null,

    html: text,

    sticker: raw?.sticker || raw?.contents?.sticker || null,

    raw
  };
}
