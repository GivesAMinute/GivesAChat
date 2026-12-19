// public/overlay/chat/modules/rewardRenderer.js

import { renderVeloraRewardCard } from "../renderers/veloraRewardCard.js";
import { randomiseCardDesign } from "../renderers/rewardCardDesigns.js";
import { playRewardSound } from "./rewardSounds.js";
import { scheduleExit } from "./chatMode.js";

/**
 * Detect OBS / GoLightstream browser source.
 * We disable popups ONLY in OBS — chat lane still renders normally.
 *
 * ⭐ IMPORTANT:
 * - iPad/iOS must NOT be suppressed
 * - Desktop browser must NOT be suppressed
 * - Only OBS browser source should be suppressed
 */
function isOBSBrowserSource() {
  const ua = navigator.userAgent || "";
  return ua.includes("OBS");   // ⭐ FIXED: URL check removed
}

export function handleReward(payload, container) {
  // ⭐ Normalize volts amount so the card renderer ALWAYS receives it
  const normalizedPayload = {
    ...payload,
    volts: payload.volts ?? payload.amount ?? payload.templateData?.amount ?? null
  };

  /* ---------------------------------------------------------
     ⭐ border.width IS THE POPUP FLAG, not styling.

     Further down, `borderWidth === 2` decides whether a reward
     also throws a popup image — it is how Benon's own design
     marks which rewards pop.

     randomiseCardDesign() therefore changes only the border
     COLOUR and leaves the width exactly as Velora sent it, so
     this value is the same before or after the swap. Read
     here from the original anyway, so the ordering can never
     matter.
  --------------------------------------------------------- */
  const borderWidth = payload.cardDesign?.border?.width ?? 3;

  /* ---------------------------------------------------------
     ⭐ RANDOM CARD DESIGN — channel point redemptions only.

     Velora sends the creator's design with the redemption;
     this swaps it for one of eight before drawing. Nothing
     changes in Velora — the dashboard still holds his own
     design, and only the overlay varies.

     Volts are deliberately excluded. They come through this
     same function but are a different kind of event with
     their own card, and varying those was not the ask.
  --------------------------------------------------------- */
  if (!normalizedPayload.volts && payload.rewardId) {
    normalizedPayload.cardDesign = randomiseCardDesign(payload.cardDesign);

    console.log(
      `[Reward] card design: ${normalizedPayload.cardDesign._designName}`
    );
  }

  const wrapper = document.createElement("div");
  wrapper.className = "chat-message platform-velora effect-enter";

  const icon = document.createElement("img");
  icon.className = "platform-icon";
  icon.src = `/icons/${payload.platform}.png`;
  wrapper.appendChild(icon);

  // ⭐ Pass normalized payload so veloraRewardCard.js can show volts amount
  const cardEl = renderVeloraRewardCard(normalizedPayload);
  wrapper.appendChild(cardEl);

  container.appendChild(wrapper);

  /**
   * ⭐ POPUP LOGIC
   * - iOS / iPad / Desktop → popup allowed
   * - OBS / GoLightstream → popup suppressed (popups overlay handles it)
   */
  const suppressPopup = isOBSBrowserSource();

  if (!suppressPopup && borderWidth === 2) {
    const popupIcon =
      cardEl.dataset.rewardIcon ||
      payload.rewardIcon ||
      null;

    if (popupIcon) {
      const popup = document.createElement("img");
      popup.className = "reward-popup-image";
      popup.src = popupIcon;

      const popupRoot = document.getElementById("reward-popup");
      if (popupRoot) {
        popupRoot.appendChild(popup);

        setTimeout(() => {
          popup.classList.add("fade-out");
          setTimeout(() => popup.remove(), 800);
        }, 4000);
      }
    }
  } else {
    if (suppressPopup) {
      console.log("[Chat] OBS detected — popup suppressed (handled by popups overlay)");
    }
  }

  // Play reward sound everywhere (chat lane always handles audio)
  playRewardSound(payload.rewardId);

  // Fade out chat lane card
  scheduleExit(wrapper);
}
