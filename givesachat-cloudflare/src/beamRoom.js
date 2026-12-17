// givesachat-cloudflare/src/beamRoom.js

import { IGNORED_SENDER_TYPES, transformBeamMessage } from "./beamTransform.js";
import { resolveKickAvatar } from "./kickAvatars.js";
import { resolveVpzoneAvatar, vpzoneUsernameFrom } from "./vpzoneAvatars.js";
import { resolveAntislaveAvatar } from "./antislaveAvatars.js";
import { resolveBlazeOgs } from "./blazeRoles.js";

/* ---------------------------------------------------------
   BeamRoom

   Holds a single long-lived SSE connection to Beam's unified
   chat and forwards messages into ChatRoom, which fans them
   out to the overlays.

   The connection lives here rather than in the browser for
   three reasons: Beam is unlikely to permit cross-origin
   EventSource, one shared connection beats one per OBS source
   and iPad, and arriving via the worker means Beam traffic
   passes through the same sanitiser as everything else.

   Beam's stream is read-only and needs no token today. When
   the public API lands, an Authorization header goes in
   connect() and nothing else has to change.
--------------------------------------------------------- */

/* ---------------------------------------------------------
   Stream URL

   Teodor: this moves from /chat-ng/ to /chat/ eventually, with
   both live for a month or two after the switchover. Set the
   BEAM_SSE_URL var in wrangler.jsonc to change it without
   touching code:

     "vars": { "BEAM_SSE_URL": "https://beamstream.gg/api/chat/..." }
--------------------------------------------------------- */
const BEAM_ROOM_ID = "625942989834817536";
const DEFAULT_BEAM_SSE_URL =
  `https://beamstream.gg/api/chat-ng/api/v1/rooms/${BEAM_ROOM_ID}/stream`;

const ALARM_INTERVAL_MS = 30_000;   // keepalive / supervisor tick

/* Durable Objects bill wall-clock duration while they are alive, and
   an open SSE connection keeps this one alive permanently. Left
   running it would bill ~10,800 GB-sec a day whether or not anyone is
   streaming — roughly 324,000 GB-sec a month against a 400,000 free
   allowance, before ChatRoom and PopupRoom are counted at all.

   So: stop reading when no overlay is connected. The next overlay to
   connect calls /start via wakeBeam() and it picks straight back up. */
const IDLE_SHUTDOWN_MS = 120_000;   // no overlays for 2 min -> stop
const TRAFFIC_GRACE_MS = 300_000;  // 5 min of real messages holds the room open

/* Safety-net interval for the ChatRoom client-count check.
   Presence is normally pushed, so this is a fallback only. */
const CLIENT_RECHECK_MS = 300_000;
const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;

export class BeamRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;

    this.running = false;
    this.backoff = MIN_BACKOFF_MS;
    this.sseUrl = env?.BEAM_SSE_URL || DEFAULT_BEAM_SSE_URL;

    // slug -> { url, expiresAt }. Lives as long as this object;
    // repopulates by itself after an eviction.
    this.kickAvatarCache = new Map();
    this.vpzoneAvatarCache = new Map();
    this.antislaveAvatarCache = new Map();

    /* Blaze OG role list. One shared entry rather than a per-user
       Map, because the API returns the whole role in one call. */
    this.blazeOgCache = { set: null, expiresAt: 0 };

    // Diagnostics, surfaced by /beam/status
    this.connectedAt = null;
    this.lastEventAt = null;
    this.lastError = null;
    this.messageCount = 0;
    this.droppedCount = 0;
    this.lastClientSeenAt = Date.now();

    /* Presence is pushed by ChatRoom. Assume someone is
       watching until told otherwise — the safety net below
       corrects it if that assumption is wrong. */
    this.clientsPresent = true;
    this.lastClientCheckAt = 0;
    this.stoppedReason = null;
  }

  /* ---------------------------------------------------------
     Is anyone actually watching? ChatRoom is the authority —
     it holds the overlay WebSockets.
  --------------------------------------------------------- */
  /* ---------------------------------------------------------
     Presence is PUSHED by ChatRoom now — see the /idle route.
     This is only a safety net for a notification that never
     arrived (an eviction mid-close, a deploy), so it runs every
     5 minutes instead of every 30 seconds.

     That single change is what lets ChatRoom hibernate.
  --------------------------------------------------------- */
  async refreshClientPresence() {
    const now = Date.now();
    if (now - this.lastClientCheckAt < CLIENT_RECHECK_MS) return;

    this.lastClientCheckAt = now;

    const count = await this.overlayCount();
    if (count === null) return;   // unknown — leave state as it was

    this.clientsPresent = count > 0;
    if (count > 0) this.lastClientSeenAt = now;
  }

  async overlayCount() {
    try {
      const id = this.env.ChatRoom.idFromName("givesachat-main-v4");
      const room = this.env.ChatRoom.get(id);

      const res = await room.fetch("https://dummy/clients");
      if (!res.ok) return null;

      const json = await res.json();
      return Number(json?.count ?? 0);
    } catch (err) {
      console.error("[BEAM] client count failed:", err);
      return null;   // unknown — err on the side of staying up
    }
  }

  async fetch(request) {
    const url = new URL(request.url);

    /* ---------------------------------------------------------
       ⭐ ?hold=<minutes> — keep the room up without being live.

       /start says "an overlay is present"; it does NOT open the
       live gate. So when the cron has seen you offline, the very
       next alarm stops the room again:

         if (!hasRecentTraffic() && (liveGate === false || ...))

       which leaves roughly a thirty second window to post a test
       message. That is a silly way to test a single platform,
       and it has now wasted time twice.

       A hold suspends the gate for a bounded period. Deliberately
       bounded rather than a flag: a permanent override left on by
       accident is exactly the 24/7 residency bug that cost 84% of
       a month's allowance, and a value that expires cannot be
       forgotten.

       Default 10 minutes, capped at 60.
    --------------------------------------------------------- */
    if (url.pathname.endsWith("/start")) {
      this.lastClientSeenAt = Date.now();
      this.clientsPresent = true;
      this.stoppedReason = null;

      const asked = Number(url.searchParams.get("hold"));
      const minutes = Number.isFinite(asked) && asked > 0
        ? Math.min(asked, 60)
        : 10;

      this.holdUntil = Date.now() + minutes * 60_000;
      console.log(`[BEAM] manual hold for ${minutes} min — live gate suspended`);

      this.ensureRunning();
      return this.json({
        ok: true,
        running: this.running,
        heldForMinutes: minutes,
        holdUntil: new Date(this.holdUntil).toISOString()
      });
    }

    if (url.pathname.endsWith("/stop")) {
      this.running = false;
      return this.json({ ok: true, running: false });
    }

    /* Pushed by ChatRoom the moment its last overlay
       disconnects. This replaces asking ChatRoom every 30
       seconds — four rooms doing that kept ChatRoom permanently
       resident and billing, which was the whole problem.

       The grace period still applies from here, so a page
       refresh doesn't tear the upstream connection down. */
    /* ---------------------------------------------------------
       ⭐ LIVE GATE — pushed by the worker's cron.

       An overlay being CONNECTED is not evidence that anyone is
       watching a stream. A monitor tab left open in a browser on a
       laptop that never sleeps is a connection that never ends,
       and under the old rule that alone held this room resident
       24 hours a day, 7 days a week — 84% of the entire monthly
       free allowance, for one room, watching nothing.

       So residency now follows the STREAM, not the socket.

       Defaults to true and is only ever set false by a positive
       "you are offline" answer. If the live check fails, errors or
       never arrives, this room keeps running — losing chat during
       a live stream is a far worse failure than an idle room.
    --------------------------------------------------------- */
    if (url.pathname.endsWith("/live")) {
      let live = true;
      let version = null;
      try {
        const body = await request.json();
        live = body?.live !== false;
        version = body?.version || null;
      } catch { /* unreadable body: assume live, per above */ }

      /* ---------------------------------------------------------
         ⭐ A DEPLOY DOES NOT NECESSARILY REPLACE THIS OBJECT.

         connect() holds an SSE stream that never ends, so this
         Durable Object can keep running the PREVIOUS build
         indefinitely after a deploy. /version answers from a
         fresh worker invocation and reports the new build, so
         everything looks deployed while the room quietly carries
         on with the old code.

         That has now cost two debugging sessions. The Arena
         duplicate was fixed by v42 and still appeared, because
         this room was running v41. During the Blaze hunt the
         same thing made a diagnostic log never appear, and I
         concluded the code path was not running when in fact the
         code was not loaded — and instrumented three wrong
         places on the strength of it.

         The supervisor now sends its VERSION every two minutes.
         If it differs from the build this object started with,
         the read loop stops; ensureRunning() picks it straight
         back up on the next tick, as a fresh instance on the new
         code. Last-Event-ID resumes the stream, so the gap costs
         nothing.
      --------------------------------------------------------- */
      if (version) {
        this.bootVersion ||= version;

        if (this.bootVersion !== version) {
          console.log(
            `[BEAM] worker is ${version}, this room started on ` +
            `${this.bootVersion} — restarting to pick up the new code`
          );
          this.bootVersion = version;
          this.running = false;
          this.stoppedReason = "version-change";
        }
      }

      this.liveGate = live;

      if (live) {
        /* Waking here is what starts the room when the stream
           begins, since the overlay may have been connected for
           hours already and will not reconnect to announce it. */
        this.clientsPresent = true;
        this.lastClientSeenAt = Date.now();
        this.ensureRunning?.();
        await this.scheduleAlarm?.();
      }

      return this.json({ ok: true, live });
    }

    if (url.pathname.endsWith("/idle")) {
      this.clientsPresent = false;
      this.lastClientSeenAt = Date.now();
      return this.json({ ok: true });
    }

    /* ---------------------------------------------------------
       Diagnostic: WHO does Blaze consider an OG?

       The badge only appears when a name matches this list, so a
       missing flame has two possible causes — the lookup failed,
       or the name did not match — and they need opposite fixes.
       Guessing between them is what made the duplicate hunt take
       four attempts.

       Answerable without being live and without sending a message.
    --------------------------------------------------------- */
    if (url.pathname.endsWith("/ogs")) {
      const set = await resolveBlazeOgs(this.env, this.blazeOgCache);
      return this.json({
        count: set.size,
        names: [...set].sort(),
        cachedUntil: new Date(this.blazeOgCache.expiresAt).toISOString()
      });
    }

    if (url.pathname.endsWith("/status")) {
      return this.json({
        running: this.running,
        reconnects: this.reconnects || 0,
        lastBadges: this.lastBadges || {},
        lastSeen: this.lastSeen || {},
        bootVersion: this.bootVersion || null,
        lastEventId: this.lastEventId || null,
        connectedForSeconds: this.connectedAt
          ? Math.round((Date.now() - this.connectedAt) / 1000)
          : null,
        connectedAt: this.connectedAt,
        lastEventAt: this.lastEventAt,
        secondsSinceLastEvent: this.lastEventAt
          ? Math.round((Date.now() - this.lastEventAt) / 1000)
          : null,
        messageCount: this.messageCount,
        droppedCount: this.droppedCount,

        /* Which platforms Beam has actually relayed since this
           connection opened. Empty for a platform means Beam is
           not sending it, which is a Beam-side question rather
           than an overlay one. */
        platformsSeen: [...(this.platformsSeen || [])],
        lastError: this.lastError,
        stoppedReason: this.stoppedReason,
        holdUntil: this.holdUntil
          ? new Date(this.holdUntil).toISOString()
          : null,
        heldNow: !!(this.holdUntil && Date.now() < this.holdUntil),
        secondsSinceOverlaySeen:
          Math.round((Date.now() - this.lastClientSeenAt) / 1000),
        sourceUrl: this.sseUrl
      });
    }

    return new Response("BeamRoom", { status: 200 });
  }

  /* ---------------------------------------------------------
     Supervisor. Durable Objects are evicted when idle, so the
     alarm both keeps this one resident and restarts the reader
     if the loop ever fell over.
  --------------------------------------------------------- */
  /* ---------------------------------------------------------
     ⭐ TRAFFIC BEATS THE GATE.

     The live gate asks one question: is the channel live on
     VELORA. That was right while Velora was the only thing that
     mattered, and wrong the moment a stream goes out to Beam or
     YouTube without Velora — the supervisor then shuts this room
     down every two minutes and chat dies mid-broadcast.

     A message arriving IS proof of a live stream somewhere. So
     recent traffic overrides the gate, and the gate still applies
     the moment the traffic stops.

     Counted only on real broadcast messages, never on keepalives
     or connection frames — the SSE keepalive would otherwise hold
     this open forever and put the 24/7 billing straight back.
  --------------------------------------------------------- */
  hasRecentTraffic() {
    return !!this.lastMessageAt &&
      Date.now() - this.lastMessageAt < TRAFFIC_GRACE_MS;
  }

  async alarm() {
    await this.refreshClientPresence();

    const idleFor = Date.now() - this.lastClientSeenAt;

    const held = this.holdUntil && Date.now() < this.holdUntil;

    if (!held && !this.hasRecentTraffic() &&
        (this.liveGate === false || (!this.clientsPresent && idleFor > IDLE_SHUTDOWN_MS))) {
      if (this.running) {
        console.log(
          `[BEAM] no overlays for ${Math.round(idleFor / 1000)}s — stopping`
        );
      }

      this.running = false;
      this.stoppedReason = "idle";

      // No alarm rescheduled: nothing left to supervise, so the
      // object can be evicted and stops billing entirely.
      return;
    }

    this.ensureRunning();
    await this.scheduleAlarm();
  }

  async scheduleAlarm() {
    try {
      await this.state.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
    } catch (err) {
      console.error("[BEAM] setAlarm failed:", err);
    }
  }

  ensureRunning() {
    if (this.running) return;

    this.running = true;
    this.lastError = null;

    // Deliberately not awaited — this runs for the lifetime of
    // the object. Failures are handled inside the loop.
    this.readLoop();
    this.scheduleAlarm();
  }

  async readLoop() {
    while (this.running) {
      try {
        await this.connect();

        // A clean end of stream is normal; reconnect promptly.
        this.backoff = MIN_BACKOFF_MS;
      } catch (err) {
        this.lastError = String(err?.message || err);
        console.error("[BEAM] stream error:", this.lastError);

        this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
      }

      if (!this.running) break;
      await new Promise((r) => setTimeout(r, this.backoff));
    }
  }

  async connect() {
    /* ---------------------------------------------------------
       ⭐ RESUME WHERE WE LEFT OFF.

       Beam stamps every frame with an id:

         event: init
         id: 876042021972742145

       That is SSE's resume marker, and until now we threw it
       away and opened each connection fresh. Anything Beam sent
       while we were between connections was simply gone — not
       delayed, gone, because a new stream starts from "now".

       An SSE connection closing periodically is normal, so those
       gaps are routine. The symptom that sent us looking: 42
       YouTube messages posted five seconds apart, all present in
       Beam's own chat, roughly every second one missing from the
       overlay. Regular reconnect gaps against a regular message
       cadence look exactly like that.

       Last-Event-ID asks Beam to replay from the last frame we
       actually processed. If Beam honours it the gap is filled;
       if it ignores the header we are no worse off than before.
       That asymmetry is why this was worth shipping without
       first proving the diagnosis.
    --------------------------------------------------------- */
    const headers = {
      "Accept": "text/event-stream",
      "Cache-Control": "no-cache"
    };

    if (this.lastEventId) {
      headers["Last-Event-ID"] = String(this.lastEventId);
    }

    const res = await fetch(this.sseUrl, { headers });

    if (!res.ok) throw new Error(`Beam SSE returned ${res.status}`);
    if (!res.body) throw new Error("Beam SSE returned no body");

    this.connectedAt = Date.now();
    this.backoff = MIN_BACKOFF_MS;

    /* Counted and surfaced on /beam/status. A reconnect is not an
       error and never appeared anywhere, so a stream flapping
       every few seconds looked identical to one held open for
       hours - and that difference is the whole question when
       messages go missing. */
    this.reconnects = (this.reconnects || 0) + 1;

    console.log(
      `[BEAM] connected to unified chat stream ` +
      `(#${this.reconnects}${this.lastEventId ? `, resuming from ${this.lastEventId}` : ", from now"})`
    );

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (this.running) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // SSE frames are separated by a blank line.
      let split;
      while ((split = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        await this.handleFrame(frame);
      }

      // Guard against a peer that never sends a frame boundary.
      if (buffer.length > 1_000_000) buffer = "";
    }

    try { reader.cancel(); } catch {}
  }

  /* ---------------------------------------------------------
     One SSE frame, e.g.

       event: messages
       id: 8760420...
       data: {"id":"...","senderType":"kick",...}
  --------------------------------------------------------- */
  async handleFrame(frame) {
    let eventName = "message";
    const dataLines = [];

    for (const line of frame.split("\n")) {
      if (line.startsWith(":")) continue;              // comment
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      /* ⭐ Only the init frame carries an SSE id: line — verified
         against the real capture, 1 id across 25 frames. Message
         frames put theirs inside the JSON instead. Both are the
         same snowflake sequence, so this seeds the resume point
         and handleFrame advances it per message below. */
      else if (line.startsWith("id:")) {
        const id = line.slice(3).trim();
        if (id && !this.lastEventId) this.lastEventId = id;
      }
    }

    if (!dataLines.length) return;

    this.lastEventAt = Date.now();

    // init and keepalive carry no chat content.
    if (eventName !== "messages") return;

    let raw;
    try {
      raw = JSON.parse(dataLines.join("\n"));
    } catch {
      console.warn("[BEAM] unparseable frame data");
      return;
    }

    // A frame may carry one message or a batch.
    const items = Array.isArray(raw) ? raw : [raw];

    for (const item of items) {
      /* ---------------------------------------------------------
         ⭐ SAY WHICH PLATFORMS ARE ACTUALLY ARRIVING.

         "YouTube isn't coming through" has three possible causes
         and no way to tell them apart from the outside: Beam is
         not relaying it, the senderType is not the string we
         expect, or the message renders empty and is dropped as
         unrenderable.

         Logged once per platform per connection, so it names the
         set without filling the tail. A platform that appears here
         and not in the overlay is our problem; one that never
         appears at all is not.
      --------------------------------------------------------- */
      const seenType = String(item?.senderType || "beam").toLowerCase();

      this.platformsSeen ||= new Set();
      if (!this.platformsSeen.has(seenType)) {
        this.platformsSeen.add(seenType);
        console.log(`[BEAM] first message from platform: ${seenType}`);
      }

      /* ---------------------------------------------------------
         ⭐ REMEMBER THE BADGE SHAPE PER PLATFORM.

         Kick has rolled out new badges — level, founder, pioneer
         — and whether we can render them depends entirely on
         whether Beam relays the types. Artwork is useless if the
         payload never says the viewer holds the badge.

         Our only captured Kick frame is from August and carries
         [{type:"owner"},{type:"verified"}], which predates them.

         Recorded as state and read from /beam/status rather than
         logged, deliberately. BeamRoom's SSE reader is one
         long-lived invocation, so a `wrangler tail` started
         afterwards never sees its console output — that cost two
         wrong conclusions during the Blaze hunt. State can be
         read whenever.

         One entry per platform, overwritten each message, so this
         cannot grow.
      --------------------------------------------------------- */
      /* ⭐ Text included as well as badges now.

         Arena messages still appear twice with v42 live, which
         rules out the senderType ignore list — arenasocial is
         provably dropped. The remaining question is whether Beam
         sends the SAME post under two labels (arenasocial, and
         again as native beam chat), which no senderType rule
         could fix without killing real Beam chat.

         Recording the text makes that answerable from one status
         call: identical text under two labels, seconds apart, is
         a double relay. Different text is two different messages
         and the duplicate is coming from somewhere else entirely. */
      this.lastSeen ||= {};
      this.lastSeen[seenType] = {
        at: new Date().toISOString(),
        name: item?.senderMeta?.displayName || null,
        badges: item?.senderMeta?.badges || [],
        text: (item?.content?.ops || [])
          .map((o) => (typeof o?.insert === "string" ? o.insert : ""))
          .join("")
          .slice(0, 60)
      };

      if (item?.senderMeta?.badges?.length) {
        this.lastBadges ||= {};
        this.lastBadges[seenType] = this.lastSeen[seenType];
      }

      const payload = transformBeamMessage(item);

      if (!payload) {
        this.droppedCount++;

        /* Dropped is ambiguous: deliberately ignored, or empty
           after rendering. Only the second is a bug, and only the
           unignored ones are worth reporting. */
        if (!IGNORED_SENDER_TYPES.includes(seenType)) {
          console.warn(
            `[BEAM] DROPPED a ${seenType} message — nothing renderable. ops=` +
            JSON.stringify(item?.content?.ops || null).slice(0, 300)
          );
        }
        continue;
      }

      // Kick doesn't come with an avatar — fill it in from
      // Kick's public API, cached per user.
      if (payload.platform === "kick" && !payload.avatar && payload.profileUrl) {
        payload.avatar = await resolveKickAvatar(
          payload.profileUrl,
          this.kickAvatarCache
        );
      }

      /* VPZONE has the same gap: Beam relays it with
         avatarUrl: null. This is what lets us delete our own
         VPZONE reader without the overlay losing pictures. */
      if (payload.platform === "vpzone" && !payload.avatar) {
        const username = vpzoneUsernameFrom({
          senderId: item?.senderId,
          profileUrl: payload.profileUrl
        });

        payload.avatar = await resolveVpzoneAvatar(
          username,
          this.vpzoneAvatarCache,
          this.env
        );
      }

      /* AntiSlave is the same again — and for a clearer reason
         than the others: their chat shows no avatars at all,
         so Beam has nothing to relay. The pictures exist on
         their profiles and are fetched by username. */
      if (payload.platform === "antislave" && !payload.avatar) {
        payload.avatar = await resolveAntislaveAvatar(
          payload.username,
          this.antislaveAvatarCache,
          this.env
        );
      }

      /* ---------------------------------------------------------
         Blaze has the gap in its BADGES rather than its avatars.

         Beam relays owner, moderator and VIP but not OG, so the
         orange flame disappeared when Blaze moved onto the relay.
         Blaze's own API still lists the role, so fill it the same
         way — from the origin platform, cached.

         Skipped entirely when Beam already said OG, so if Beam
         starts relaying it this costs nothing and can simply be
         deleted.
      --------------------------------------------------------- */
      if (payload.platform === "blaze" && !payload.badges?.includes("og")) {
        const ogs = await resolveBlazeOgs(this.env, this.blazeOgCache);

        if (ogs.size && typeof payload.username === "string") {
          if (ogs.has(payload.username.toLowerCase())) {
            payload.badges = [...(payload.badges || []), "og"];
          }
        }
      }

      /* ---------------------------------------------------------
         ⭐ RESUME POINT, and the duplicate guard it needs.

         Advanced per message because message frames have no SSE
         id: line — the id lives in the payload. Without this the
         resume marker would stay pinned to whatever init issued
         when the connection opened.

         The guard is the other half. A replay is allowed to be
         INCLUSIVE of the id we ask from, so resuming could
         re-deliver the last message we already put on screen.
         Re-reading a message the viewer already saw is a worse
         failure than the gap this fixes, so ids we have already
         broadcast are skipped.

         Capped and trimmed: this room can run for a whole stream
         and an unbounded Set is a slow leak.
      --------------------------------------------------------- */
      const msgId = item?.id || payload.messageId || null;

      if (msgId) {
        this.recentIds ||= new Set();

        if (this.recentIds.has(msgId)) {
          console.log(`[BEAM] skipped ${msgId} — already delivered (resume replay)`);
          continue;
        }

        this.recentIds.add(msgId);
        if (this.recentIds.size > 300) {
          // Sets iterate in insertion order, so this drops oldest.
          for (const old of this.recentIds) {
            this.recentIds.delete(old);
            if (this.recentIds.size <= 200) break;
          }
        }

        this.lastEventId = msgId;
      }

      this.messageCount++;
      this.lastMessageAt = Date.now();
      await this.broadcast(payload);
    }
  }

  async broadcast(payload) {
    try {
      const id = this.env.ChatRoom.idFromName("givesachat-main-v4");
      const room = this.env.ChatRoom.get(id);

      await room.fetch(
        new Request("https://dummy/broadcast", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        })
      );
    } catch (err) {
      console.error("[BEAM] broadcast failed:", err);
    }
  }

  json(body) {
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  }
}
