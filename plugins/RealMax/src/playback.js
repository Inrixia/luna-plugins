import { MediaItem, PlayState, Quality, redux } from "@luna/lib";
import { trace, unloads } from "./index.safe";
import { electronMode, interceptPlayback } from "./client.js";
import { settings, setCheck, report } from "./storage.js";
import { format } from "./verify.js";
import { announce, updateNotice } from "./popup.js";
import { rememberEdition } from "./discover.js";
import { recordingCode, isExcluded, verifiedMatch, findReplacement } from "./exclusions.js";
import { preferred, asId, playRelease } from "./preferred.js";

let warm = new Map();
// Short-lived misses avoid repeating expensive searches on replay and preload.
let misses = new Map();
let missPolicy = () => JSON.stringify([settings.keepVersion, settings.neverUse, settings.pairs]);
function recentMiss(id) {
  const key = String(id), entry = misses.get(key);
  if (!entry) return false;
  if (entry.until <= Date.now() || entry.policy !== missPolicy()) {
    misses.delete(key);
    return false;
  }
  return true;
}
function rememberMiss(id, policy) {
  if (!active || policy !== missPolicy()) return;
  misses.set(String(id), { until: Date.now() + 60000, policy });
  if (misses.size > 256) misses.delete(misses.keys().next().value);
}
let active = true;
let generation = 0;
unloads.add(() => {
  active = false;
  generation++;
});
async function getMaxItemQuiet(item, manual = false) {
  if (!active || item?.contentType !== "track") return;
  const pinned = preferred(item.id);
  if (pinned) return MediaItem.fromId(asId(item.id, pinned));
  if (Object.values(settings.pairs).includes(String(item.id))) return;
  const saved = warm.get(String(item.id));
  if (saved && saved.until > Date.now() && !isExcluded("keepVersion", item.id) && !isExcluded("neverUse", saved.track.id)) return saved.track;
  if (isExcluded("keepVersion", item.id) || item.bestQuality >= Quality.Max) return;
  if (!manual && recentMiss(item.id)) return;
  const policy = missPolicy();
  const better = await findReplacement(item);
  if (!better) rememberMiss(item.id, policy);
  if (!active || !better || better.tidalItem.allowStreaming === false || better.tidalItem.streamReady === false || better.contentType !== "track" || String(better.id) === String(item.id) || better.bestQuality <= item.bestQuality && !verifiedMatch(better) || isExcluded("keepVersion", item.id) || isExcluded("neverUse", better.id)) return;
  rememberEdition(item.tidalItem, better.tidalItem);
  if (item.tidalItem.album?.id && better.tidalItem.album?.id && item.tidalItem.trackNumber && better.tidalItem.trackNumber) {
    warm.set(String(item.id), { track: better, until: Date.now() + 6e5 });
    if (warm.size > 96) warm.delete(warm.keys().next().value);
  }
  return better;
}
async function lookup(id) {
  if (isExcluded("keepVersion", id) || !preferred(id) && recentMiss(id)) return;
  const item = await MediaItem.fromId(id);
  if (!item) return;
  const better = await getMaxItemQuiet(item);
  if (better) return { item, better };
}
// Electron's public action helpers may synchronously call our interceptors
// again. Allow only our own synchronous redispatch through, not user actions.
let redispatching = false;
function dispatchAddNow(payload) {
  redispatching = true;
  try { return redux.actions["playQueue/ADD_NOW"](payload); }
  finally { redispatching = false; }
}
interceptPlayback([
  "playQueue/MOVE_NEXT",
  "playQueue/MOVE_PREVIOUS",
  "playQueue/MOVE_TO",
  "playQueue/CLEAR_QUEUE",
  "playQueue/ADD_TRACK_LIST_TO_PLAY_QUEUE"
], () => {
  generation++;
});
interceptPlayback("playQueue/ADD_NOW", (payload) => {
  if (redispatching) return;
  const ticket = ++generation;
  const ids = payload?.mediaItemIds;
  const pos = payload?.fromIndex ?? 0;
  if (!Array.isArray(ids) || ids[pos] == null) return;
  const pinned = preferred(ids[pos]);
  if (pinned) {
    const mediaItemIds = [...ids];
    mediaItemIds[pos] = asId(ids[pos], pinned);
    announce(ids[pos], pinned);
    dispatchAddNow({ ...payload, mediaItemIds });
    report("Requested preferred release " + ids[pos] + " \u2192 " + pinned);
    return true;
  }
  // Known misses and explicitly kept tracks need no interception delay.
  if (isExcluded("keepVersion", ids[pos]) || recentMiss(ids[pos])) return;
  let timer;
  const deadline2 = new Promise((resolve) => {
    timer = setTimeout(() => resolve(undefined), 250);
  });
  Promise.race([lookup(ids[pos]), deadline2]).catch((err) => {
    console.warn("[RealMAX] Lookup failed", err);
    return undefined;
  }).then((result) => {
    clearTimeout(timer);
    if (!active || ticket !== generation) return;
    const mediaItemIds = [...ids];
    if (result) {
      mediaItemIds[pos] = asId(ids[pos], String(result.better.id));
      announce(result.item.id, result.better.id, result.item);
    }
    dispatchAddNow({ ...payload, mediaItemIds });
    if (result) {
      report("Selected " + result.item.id + " \u2192 " + result.better.id);
    }
  }).catch(trace.err.withContext("ADD_NOW"));
  return true;
});
let pending = new WeakSet();
let upgraded = new WeakSet();
let staged = new Map();
let aheadKey = "";
let lastAttempt = 0;
let attempts = 0;
function lookAhead(snap) {
  const { q, c, key } = snap;
  const next = q.elements[q.currentIndex + 1];
  if (!next || c.desiredPlaybackState !== "PLAYING" && c.playbackState !== "PLAYING") return;
  const fingerprint = key + "/" + next.uid + "/" + next.mediaItemId;
  if (fingerprint !== aheadKey) {
    aheadKey = fingerprint;
    attempts = 0;
  }
  if (attempts >= 2 || attempts && Date.now() - lastAttempt < 12e3) return;
  lastAttempt = Date.now();
  attempts++;
  void prepareNext().catch(trace.err.withContext("lookAhead"));
  if (attempts !== 1) return;
  const slots = q.elements.slice(q.currentIndex + 2, q.currentIndex + 4);
  void (async () => {
    for (const entry of slots) {
      if (!active || snapshot()?.key !== key || !entry?.mediaItemId) break;
      await lookup(entry.mediaItemId).catch(() => undefined);
    }
  })().catch(() => {
  });
}
async function prepareNext(expected) {
  const queue = PlayState.playQueue;
  const index = queue?.currentIndex + 1;
  const slot = queue?.elements?.[index];
  if (!active || !slot || slot.mediaItemId == null || index < 1 || expected != null && String(slot.mediaItemId) !== String(expected) || pending.has(slot) || upgraded.has(slot)) return;
  pending.add(slot);
  try {
    const result = await lookup(slot.mediaItemId);
    const live = PlayState.playQueue;
    const currentSlot = live?.elements?.[index];
    if (!active || !result || !live || live.currentIndex !== index - 1 || !(currentSlot === slot || slot.uid != null && currentSlot?.uid === slot.uid && String(currentSlot.mediaItemId) === String(slot.mediaItemId) && currentSlot.context === slot.context)) return;
    if (isExcluded("keepVersion", slot.mediaItemId) || isExcluded("neverUse", result.better.id)) return;
    // Electron RESET rebuilds the active player, sometimes leaving it paused.
    // Warm the lookup only; observe() upgrades on the actual transition.
    if (electronMode) return;
    const elements = [...live.elements];
    const replacement = { ...currentSlot, mediaItemId: asId(slot.mediaItemId, String(result.better.id)) };
    upgraded.add(replacement);
    elements[index] = replacement;
    const originalSource = live.originalSource?.map((entry) => entry === slot || slot.uid != null && entry.uid === slot.uid && entry.mediaItemId === slot.mediaItemId ? { ...entry, mediaItemId: asId(slot.mediaItemId, String(result.better.id)) } : entry);
    PlayState.updatePlayQueue({ elements, ...originalSource ? { originalSource } : {} });
    if (slot.uid != null) {
      staged.set(slot.uid, { source: String(slot.mediaItemId), target: String(result.better.id) });
      if (staged.size > 40) staged.delete(staged.keys().next().value);
    }
    announce(result.item.id, result.better.id, result.item, slot.uid);
  } finally {
    pending.delete(slot);
  }
}
interceptPlayback("player/PRELOAD_ITEM", (p) => {
  if (p?.productId != null && p.productType !== "video")
    void prepareNext(p.productId).catch(trace.err.withContext("preload"));
});
MediaItem.onMediaTransition(unloads, () => prepareNext().catch(trace.err.withContext("transition")));
let lastKey = "";
let epoch = 0;
let requested;
let latest = "";
function show(message) {
  latest = message;
  report(message);
}
function snapshot() {
  const q = PlayState.playQueue;
  const c = PlayState.playbackControls;
  const slot = q?.elements?.[q.currentIndex];
  if (!slot || !c) return;
  const id = String(slot.mediaItemId);
  const actual = c.playbackContext?.actualProductId;
  const selected = c.mediaProduct?.productId;
  const key = [q.currentIndex, slot.uid, id].join("/");
  return { key, id, actual, selected, slot, q, c };
}
async function checkCurrent(start, turn, manual) {
  const { key, slot, id } = start;
  const valid = () => active && turn === epoch && snapshot()?.key === key;
  const began = Date.now();
  show("Checking track " + id + "\u2026");
  const pinned = preferred(id);
  if (pinned) {
    const summary2 = "Preferred release " + id + " \u2192 " + pinned;
    if (!manual && start.c.latestCurrentTime > 8 && String(start.actual) === id) return show(summary2 + " \u2022 Press Check & play to switch.");
    requested = { id: pinned, description: summary2, at: Date.now() };
    show(summary2 + " \u2022 Requesting playback");
    announce(id, pinned);
    try {
      await playRelease(pinned, !manual);
    } catch (err) {
      if (valid()) show(summary2 + " \u2022 Could not queue release");
    }
    return;
  }
  if (Object.values(settings.pairs).includes(id)) {
    return show("Preferred release selected [" + id + "]. See the player reading below.");
  }
  const item = await MediaItem.fromId(slot.mediaItemId);
  if (!valid()) return;
  if (!item || item.contentType !== "track") return show(id + " \u2022 Track metadata unavailable");
  const title = item.tidalItem.title + " [" + id + "]";
  if (isExcluded("keepVersion", item.id)) return show(title + " \u2022 Kept by your exclusion list");
  if (item.bestQuality >= Quality.Max) return show(title + " \u2022 Already listed as HiRes");
  const better = await getMaxItemQuiet(item, manual);
  if (!valid()) return;
  const label = title + " \u2022 " + item.bestQuality.name + " \u2022 " + (recordingCode(item) || "Missing recording ID");
  if (!better) return show(label + "\nNo higher-quality match found");
  const now = snapshot();
  const summary = label + "\nFound " + better.bestQuality.name + " [" + better.id + "]";
  if (now.c.desiredPlaybackState !== "PLAYING" && now.c.playbackState !== "PLAYING" || now.selected != null && String(now.selected) !== id && String(now.actual) !== id || !manual && (Date.now() - began > 8e3 || String(now.actual) === id && now.c.latestCurrentTime > 8)) {
    return show(summary + " \u2022 Press Check & play while playing to switch");
  }
  requested = { id: String(better.id), description: summary, at: Date.now() };
  announce(id, better.id, item);
  show(summary + " \u2022 Requesting playback");
  try {
    await playRelease(String(better.id), !manual);
  } catch {
    if (valid()) show(summary + " \u2022 Could not queue release");
  }
}
let mismatch = "";
let since = 0;
let attempted = "";
function recoverBuffered(snap) {
  const { slot, id, key, actual, c } = snap;
  const saved = staged.get(slot.uid);
  if (!saved || saved.target !== id || saved.source !== String(actual)) {
    mismatch = "";
    if (String(actual) === id) staged.delete(slot.uid);
    return;
  }
  if (key !== mismatch) {
    mismatch = key;
    since = Date.now();
    return;
  }
  if (attempted === key || Date.now() - since < 1400 || !(c.latestCurrentTime >= 0 && c.latestCurrentTime <= 8) || c.desiredPlaybackState !== "PLAYING" || isExcluded("keepVersion", saved.source) || isExcluded("neverUse", id)) return;
  attempted = key;
  requested = { id, description: "Switching buffered track " + saved.source + " \u2192 " + id, at: Date.now() };
  void playRelease(id, true).catch(() => show("Buffered track did not switch. Select the track again."));
}
function observe(manual = false) {
  if (!active) return;
  try {
    const snap = snapshot();
    if (!snap) {
      lastKey = "";
      return;
    }
    const { key, id, c, actual, selected } = snap;
    updateNotice(snap.slot, c.playbackContext);
    if (!manual) {
      lookAhead(snap);
      recoverBuffered(snap);
    }
    if (manual && requested?.id === id && String(actual) !== id && c.desiredPlaybackState === "PLAYING") {
      requested.at = Date.now();
      PlayState.play(snap.slot.mediaItemId);
      show(requested.description + " \u2022 Requested playback");
      return;
    }
    if (requested && !manual) {
      if (requested.id !== id && key === lastKey && Date.now() - requested.at < 3e3) return;
      if (requested.id === id) {
        lastKey = key;
        if (String(actual) === id) {
          show(requested.description + "\nPlayer confirmed " + id + " \u2022 " + format(c.playbackContext));
          requested = undefined;
        } else if (Date.now() - requested.at > 6e3) {
          show(requested.description + "\nQueue changed but player did not confirm. Try Check & play.");
        }
        return;
      }
      requested = undefined;
    }
    if (!manual && key === lastKey) return;
    if (c.desiredPlaybackState !== "PLAYING" && c.playbackState !== "PLAYING" && !(preferred(id) && manual)) {
      if (manual) show("Start playback first");
      return;
    }
    if (selected != null && String(selected) !== id && String(actual) !== id && !(preferred(id) && manual)) {
      if (manual) show("Queue and player disagree. Select the track again.");
      return;
    }
    lastKey = key;
    requested = undefined;
    const turn = ++epoch;
    const timer = setTimeout(() => {
      if (active && epoch === turn && latest.startsWith("Checking")) show(id + " \u2022 Lookup is taking longer than expected");
    }, 8500);
    void checkCurrent(snap, turn, manual).catch((err) => {
      if (active && epoch === turn) show(id + " \u2022 " + (err?.message === "Recording lookup unavailable" ? err.message : "Lookup failed. Check the plugin log."));
      console.warn("[RealMAX] Current track", err);
    }).finally(() => clearTimeout(timer));
  } catch {
    if (manual) show("Player state unavailable");
  }
}
setCheck(() => observe(true));
let poll = setInterval(() => observe(), 350);
unloads.add(() => clearInterval(poll));

export { getMaxItemQuiet };
