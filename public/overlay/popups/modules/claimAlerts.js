// public/overlay/popups/modules/claimAlerts.js

import sharedPopups from "/overlay/shared/_sharedPopups.js";
import { renderVeloraAlertCard } from "./veloraRendererPopups.js";
import { runConfetti, runBalloons } from "./celebrations.js";
import { isMilestone, runMilestone } from "./milestone.js";
import {
  veloraCardValues,
  renderVeloraTemplate
} from "/overlay/shared/veloraCardVariables.js";

/* ---------------------------------------------------------
   1st / 2nd GIVER claims

   Velora sends these as ordinary channel point redemptions,
   but they're once-off: only one person can ever be 1st to a
   stream. They get their own treatment in the popups overlay
   rather than scrolling past in the chat lane.

   Matched on reward ID first, since that's exact. Titles are
   a fallback in case the rewards are ever recreated with new
   IDs — recreating them is the one thing that would silently
   break the ID match.
--------------------------------------------------------- */
const CLAIM_REWARDS = {
  "58dd6d31-8df9-43a5-8f45-7015be44eaa2": { place: "1st", effect: "confetti" },
  "f49bd3f1-ae87-4359-b15b-7c28857d036f": { place: "2nd", effect: "balloons" }
};

/* ---------------------------------------------------------
   ⭐ A WORD IN A NAME IS NOT EVIDENCE.

   This used to be a bare word match:

     /\b(first|1st)\b/i   -> confetti
     /\b(second|2nd)\b/i  -> balloons

   so ANY reward whose title contained "first" or "second" was
   treated as a GIVER claim. "I Loved The Second One Too", a
   Trump soundboard clip, played the full 2nd-place balloons
   celebration instead of its own alert.

   That is a bad failure in both directions: the clip's own
   alert never fires, and a celebration that is supposed to
   happen once per stream fires on a redemption anyone can
   trigger repeatedly.

   Replaced with two signals that actually mean "claim":

   1. The card TEMPLATE. Velora sends these unsubstituted, and
      {place}/{times} appear only on claim cards — its editor
      requires all three placeholders there and offers them
      nowhere else. The template also names the place, so it
      identifies which claim.

   2. The title SUFFIX "(1st)" / "(2nd)", which Velora appends
      to a claim reward automatically. Requiring the brackets
      matches the real reward and rejects a name that merely
      mentions the word.

   Ids remain first and remain exact. Kept in sync with
   veloraTransform.js in the worker — both had this bug.
--------------------------------------------------------- */
const PLACE_EFFECTS = {
  "1st": { place: "1st", effect: "confetti" },
  "2nd": { place: "2nd", effect: "balloons" }
};

const TITLE_PLACE = /\((1st|2nd)\)/i;

function claimCardText(data = {}) {
  const card = data.cardDesign || data.reward?.cardDesign || {};

  return [card.textLine1?.content, card.textLine2?.content]
    .filter(Boolean)
    .join(" ");
}

function placeFromCard(data) {
  const text = claimCardText(data);

  // No claim placeholders means it is not a claim card.
  if (!/\{place\}|\{times\}/i.test(text)) return null;

  if (/\b1st\b/i.test(text)) return "1st";
  if (/\b2nd\b/i.test(text)) return "2nd";

  return null;
}

/* 15s -> 22s. The effects now stop respawning partway through
   and taper out, and the thinning-out needs runtime to be worth
   watching. See RESPAWN_FRACTION in celebrations.js. */
const EFFECT_DURATION_MS = 22000;
const CARD_FALLBACK_MS = 10000;

/* ---------------------------------------------------------
   How long a MILESTONE card and its effect stay up, in
   seconds — matched to the two audio clips, measured rather
   than estimated:

     1st  43.2s
     2nd  15.9s

   Rounded up slightly so the visuals outlast the last beat
   instead of cutting it off. The scattered numerals have
   their own, more accurate stop: they end on the audio's
   `ended` event. These values exist because the card renderer
   wants a number up front.
--------------------------------------------------------- */
const MILESTONE_CARD_SECONDS = { "1st": 44, "2nd": 17 };

export function identifyClaim(data) {
  if (!data) return null;

  /* ---------------------------------------------------------
     ⭐ builtInType FIRST — the same order the worker uses.

     Velora now states `first` or `second` on the redemption
     outright. It is the source {Place} resolves from, so it is
     Velora's own answer rather than our inference, and unlike
     the id it survives a reward being recreated.

     The two surfaces MUST agree on this. The popups decide
     which celebration plays and the worker decides what the
     chat lane says; a disagreement means balloons over a card
     that reads "1st", and nobody would know which was right.
  --------------------------------------------------------- */
  const builtIn = String(
    data.builtInType || data.reward?.builtInType || ""
  ).trim().toLowerCase();

  if (builtIn === "first") return PLACE_EFFECTS["1st"];
  if (builtIn === "second") return PLACE_EFFECTS["2nd"];

  const byId =
    CLAIM_REWARDS[data.rewardId] || CLAIM_REWARDS[data.reward?.id];
  if (byId) return byId;

  const fromCard = placeFromCard(data);
  if (fromCard) return PLACE_EFFECTS[fromCard];

  const title = String(data.rewardTitle || data.reward?.name || "");
  const suffix = title.match(TITLE_PLACE);
  if (suffix) return PLACE_EFFECTS[suffix[1].toLowerCase()];

  /* ⚠️ No bare word fallback. See above — an unrecognised
     reward playing its own alert is correct; a soundboard clip
     hijacking the balloons is not. */
  return null;
}

export function isClaimRedemption(data) {
  return identifyClaim(data) !== null;
}

/* ---------------------------------------------------------
   Velora's card templates arrive unsubstituted:

     "{username} was the 1st GIVER to this stream!"
     "This is their {times} time claiming {place}!"

   Every token in those lines is now resolvable. {Times} comes
   from counts.lifetime and {Place} from builtInType — both were
   missing from the payload originally and were added by Velora
   after we asked. Substitution follows their documented rules
   and lives in the shared module.
--------------------------------------------------------- */
export function buildClaimText(data, place, milestone = false) {
  const design = data.cardDesign || {};

  /* Our own reward-id match is passed as the fallback only.
     builtInType wins when present — it is Velora's own answer to
     the same question, and it survives the rewards being
     recreated with new ids. */
  const values = veloraCardValues(data, { place });

  const line1 =
    renderVeloraTemplate(design.textLine1?.content, values).trim() ||
    `${values.user} was ${values.place || place} to the stream!`;

  /* ---------------------------------------------------------
     ⭐ Line 2 composed, not templated — matching the chat lane.

     Velora's card reads "net-TV has been 1st 17 times!". The
     saved textLine2 template is "This is their {Times} time
     claiming {Place}!", which hard-codes the singular and reads
     "their 17 time". No arrangement of {Tokens} fixes that: the
     template has one fixed noun and the count is not known when
     it is written.

     So both surfaces compose this line from the number and
     pluralise it. Line 1 is still the creator's template on both,
     so wording edits in Velora's designer still flow through
     where they matter.

     Absent {Times} means 1 — Velora's documented reading — so
     this agrees with their card even with no count.
  --------------------------------------------------------- */
  const times = Number(values.times);
  const n = Number.isFinite(times) && times >= 1 ? times : 1;
  const placeWord = values.place || place;

  /* ---------------------------------------------------------
     ⭐ MILESTONE WORDING.

     On the 100th, 200th, 300th the ordinary "has been 1st 200
     times!" undersells it — it reads the same as 199 did. Both
     lines change so the card says plainly that a milestone has
     been hit, and the number is repeated in words the viewer
     can act on rather than just counted.

     Line 1 overrides the creator's template here, which it
     does NOT do for an ordinary claim. That is deliberate: a
     once-every-hundred event is worth its own sentence, and
     the template has no way to know it is special.
  --------------------------------------------------------- */
  /* ⚠️ The wording below says what the number MEANS.

     The first version read "just hit 200 2nd claims!", which
     was wrong twice over. It jams two numbers together — "200
     2nd" — and it describes the count as if it were the place,
     so a 2nd-place milestone looked like it was announcing
     200th place. What actually happened is that someone got
     2nd to the stream for the 200th time, and the card has to
     say that plainly. */
  if (milestone && placeWord) {
    return {
      line1: `🏆 MILESTONE — ${n} TIMES! 🏆`,
      line2: `${values.user} has been ${placeWord} to the stream ${n} times!`
    };
  }

  const line2 = placeWord
    ? `${values.user} has been ${placeWord} ${n} time${n === 1 ? "" : "s"}!`
    : renderVeloraTemplate(design.textLine2?.content, values).trim();

  return { line1, line2 };
}

/* ---------------------------------------------------------
   Sound

   The webhook payload calls it alertSoundUrl, but the popups
   overlay receives these over Velora's socket, which may name
   it differently — so check every plausible field.

   Played here rather than by the alert renderer, which does
   `audio.play().catch(() => {})` and swallows the reason. When
   a sound fails to fire mid-stream, silence is the one thing
   that isn't useful.
--------------------------------------------------------- */
function resolveClaimSound(data) {
  const candidates = [
    data.alertSoundUrl,
    data.customSoundUrl,
    data.soundUrl,
    data.itemSoundUrl,
    data.alertSound,
    data.cardDesign?.sound?.url,
    data.cardDesign?.soundUrl
  ];

  for (const url of candidates) {
    if (typeof url === "string" && /^https?:\/\//i.test(url)) return url;
  }

  return null;
}

function playClaimSound(data) {
  const url = resolveClaimSound(data);

  if (!url) {
    console.warn(
      "[Claim] no sound URL on payload. Fields present:",
      Object.keys(data || {}).join(", ")
    );
    return;
  }

  console.log("[Claim] playing", url);

  try {
    const audio = new Audio(url);
    audio.volume = Number(data.itemSoundVolume) || 1.0;

    audio.addEventListener("error", () => {
      // .ogg plays in OBS (Chromium) but not Safari/iOS
      console.warn("[Claim] audio failed to load:", url, audio.error?.code);
    });

    audio.play()
      .then(() => console.log("[Claim] sound started"))
      .catch((err) => {
        console.warn(
          "[Claim] play() refused:",
          err?.name || err,
          "— likely autoplay policy; OBS normally allows it"
        );
      });
  } catch (err) {
    console.warn("[Claim] audio threw:", err);
  }
}

/* ---------------------------------------------------------
   Velora's cardDesign stores colours as objects:

     "color": { "type": "solid", "value": "#ffffff" }

   but renderVeloraAlertCardNow assigns card.textLine1.color
   straight to style.color, which silently does nothing with an
   object. Flattening it here means the card actually picks up
   Velora's intended colour.
--------------------------------------------------------- */
function flattenColor(color) {
  if (!color) return null;
  if (typeof color === "string") return color;
  return color.value || color.color || null;
}

function normaliseCardDesign(data, line1, line2) {
  const design = data.cardDesign || {};

  return {
    ...design,
    textLine1: {
      ...(design.textLine1 || {}),
      content: line1,
      color: flattenColor(design.textLine1?.color)
    },
    textLine2: line2
      ? {
          ...(design.textLine2 || {}),
          content: line2,
          color: flattenColor(design.textLine2?.color)
        }
      : undefined
  };
}

/* ---------------------------------------------------------
   Avatar

   Goes straight onto img.src, so it is checked before use — an
   author-supplied field should never reach a src unvalidated.
   Falls back to the Velora mark rather than null, which would
   render as a broken image icon.
--------------------------------------------------------- */
function claimAvatar(data) {
  const url = data.avatarUrl || data.userAvatarUrl || data.profileImageUrl;

  if (typeof url === "string" && /^https:\/\/[^"'<>\s]+$/i.test(url)) {
    return url;
  }

  return "/icons/velora.png";
}

/* ---------------------------------------------------------
   Render

   Uses the "stream alert" bubble — the gold-bordered card the
   chat overlay already uses for follows, subs and Volts — rather
   than the big sticker treatment other popups get.

   Two deliberate differences from the chat overlay's version:
   no platform icon outside the bubble, and no slide-out. This
   overlay is a standalone card in the middle of the screen, not
   a message in a lane, so sliding it sideways makes no sense.

   Queued through renderVeloraAlertCard so two claims arriving
   together don't draw on top of each other; the variant tells
   the renderer which card to build.

   Sound and celebration are ours; lifetime and fade are the
   renderer's.
--------------------------------------------------------- */
/* ---------------------------------------------------------
   ⭐ PREVIEW — the whole century celebration, on demand.

   A real 100th claim cannot be summoned, and lowering
   MILESTONE_EVERY to test would change the live trigger and
   risk being left that way. This fakes a payload instead and
   sends it through renderClaimAlert, so what you see is the
   real path: the enlarged card, the milestone wording, the
   clip, the scattered numerals and the effect.

   ⚠️ Reached only from the query string, never from a socket
   message — the same rule the ?celebrate= preview follows, so
   nothing on the wire can start a 43-second takeover on a live
   overlay.
--------------------------------------------------------- */
const PREVIEW_REWARD_IDS = {
  "1st": "58dd6d31-8df9-43a5-8f45-7015be44eaa2",
  "2nd": "f49bd3f1-ae87-4359-b15b-7c28857d036f"
};

export function previewMilestone(times = 100, place = "1st") {
  const p = place === "2nd" ? "2nd" : "1st";

  /* ⭐ Always 100, whatever is asked for.

     The milestone fires at exactly 100 and nowhere else, so a
     preview that rendered 200 would be showing something that
     can never occur — which is how "there is no 200" came to
     be on screen in the first place. */
  times = 100;

  return renderClaimAlert({
    rewardId: PREVIEW_REWARD_IDS[p],
    displayName: "net-TV",
    username: "net-TV",

    /* Where the real count lives — see the note in
       veloraTransform.js. */
    counts: { lifetime: Number(times) || 100 },
    builtInType: p === "1st" ? "first" : "second",

    /* Velora's own templates, unsubstituted, exactly as they
       arrive. Line 1 gets overridden by the milestone wording;
       including it proves that override actually happens. */
    cardDesign: {
      textLine1: { content: "{username} was the 1st GIVER to this stream!" },
      textLine2: { content: "This is their {times} time claiming {place}!" }
    }
  });
}

export function renderClaimAlert(data) {
  const claim = identifyClaim(data);
  if (!claim) return false;

  /* ---------------------------------------------------------
     ⭐ IS THIS THE 100th, 200th, 300th?

     Read from the same place buildClaimText reads it, so the
     number on the card and the number that triggers the
     takeover can never disagree.

     ⚠️ A MISSING COUNT IS NOT A MILESTONE. Velora documents an
     absent counts.lifetime as meaning 1, and buildClaimText
     renders 1 accordingly — but isMilestone() is given the raw
     value, not that fallback, so "we don't know" can never be
     mistaken for a hundredth claim.
  --------------------------------------------------------- */
  const rawTimes = veloraCardValues(data, { place: claim.place }).times;
  const milestone = isMilestone(rawTimes);

  const { line1, line2 } = buildClaimText(data, claim.place, milestone);

  sharedPopups.wake();
  sharedPopups.markPopupEvent();

  renderVeloraAlertCard({
    variant: "claim",
    event: "channel.stream_alert",
    alertType: "claim",
    timestamp: Date.now(),

    line1,
    line2,

    displayName: data.displayName || data.username || null,
    username: data.username || null,
    avatarUrl: claimAvatar(data),

    cardDesign: normaliseCardDesign(data, line1, line2),

    // Deliberately null — the sound is played by playClaimSound()
    // below so failures are reported rather than swallowed.
    // Setting this too would play it twice.
    customSoundUrl: null,

    /* A milestone card stays up for the whole clip. 43s for
       1st, 16s for 2nd — read off the files, not guessed. */
    duration: milestone
      ? MILESTONE_CARD_SECONDS[claim.place] || 20
      : Number(data.alertDuration) || CARD_FALLBACK_MS / 1000,

    /* Picked up by the renderer and put on the card element.
       Scaling is done in CSS so Velora's own card design — its
       colours, fonts and border — survives intact. */
    extraClass: milestone ? "milestone-card" : null
  });

  if (milestone) {
    /* ⭐ The milestone clip REPLACES the reward's own sound.

       playClaimSound() would start Velora's configured alert
       sound at the same moment, and two pieces of audio over
       one celebration is worse than either alone. */
    runMilestone(Number(rawTimes), claim.place);

    /* The effect runs as long as the audio does, instead of
       the usual 22s, so the screen does not go quiet halfway
       through a 43-second clip. */
    const ms = (MILESTONE_CARD_SECONDS[claim.place] || 20) * 1000;

    /* ---------------------------------------------------------
       ⭐ TWO DIALS, and the second one is what actually keeps
          the show alive for the whole clip.

       fireworks: 2.6  — shorter gaps between launches, wider
         and faster bursts, more confetti. Only confetti has
         rockets, so 2nd place takes the plain balloon path.

       respawn: 0.9  — how far through the run new pieces keep
         arriving. The default 0.45 is tuned for a 22-second
         claim; on the 43-second milestone it meant nothing new
         spawned after about 20 seconds and the sky was bare
         while the music still had half to go. It gates rockets
         too, so the fireworks stopped dead at the same point.
         0.9 keeps it filling nearly to the end and leaves a
         short taper rather than an abrupt cut.

       Both are passed to balloons as well: the 2nd-place clip
       is 16s and ran into the same emptying problem, just less
       visibly.
    --------------------------------------------------------- */
    /* fadeMs: the default 500ms tail is for a run that has
       already thinned out. This one spawns to 90% and so hits
       the end with a full sky, where half a second looks like
       the power being cut. 2.5s lets it recede instead. */
    const effectOpts = { fireworks: 2.6, respawn: 0.9, fadeMs: 2500 };

    if (claim.effect === "confetti") runConfetti(ms, effectOpts);
    else runBalloons(ms, effectOpts);

    return true;
  }

  playClaimSound(data);

  if (claim.effect === "confetti") runConfetti(EFFECT_DURATION_MS);
  else runBalloons(EFFECT_DURATION_MS);

  return true;
}
