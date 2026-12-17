import { ContextMenu, MediaItem, MediaItems, Quality, TidalApi, redux } from "@luna/lib";
import { unloads } from "./index.safe";
import { settings } from "./storage.js";
import { electronMode } from "./client.js";
import { discover } from "./discover.js";

let recordingCode = (item) => item.tidalItem.isrc;
let isExcluded = (list, id) => String(id) in settings[list];
let fromRecording = async (mediaItem) => {
  if (isExcluded("keepVersion", mediaItem.id)) return;
  if (mediaItem.bestQuality >= Quality.Max) return;
  if (!mediaItem.tidalItem.isrc && mediaItem.fetchTidalMediaItem) {
    await mediaItem.fetchTidalMediaItem().catch(() => {
    });
  }
  const code = recordingCode(mediaItem);
  let issue = false;
  if (code && TidalApi?.fetch && !(electronMode && typeof TidalApi.isrc === "function")) {
    try {
      const country = redux.store.getState().session.countryCode;
      const seen = new Set([String(mediaItem.id)]);
      let cursor = "";
      for (let page = 0; page < 5; page++) {
        const url = new URL("https://openapi.tidal.com/v2/tracks");
        url.searchParams.set("countryCode", country);
        url.searchParams.set("filter[isrc]", code);
        if (cursor) url.searchParams.set("page[cursor]", cursor);
        const reply = await TidalApi.fetch(url.href);
        if (!Array.isArray(reply?.data)) {
          issue = true;
          break;
        }
        const rows2 = reply.data.filter((r) => r.id && !seen.has(String(r.id)) && !isExcluded("neverUse", r.id) && (!r.attributes?.isrc || r.attributes.isrc === code));
        const hi = (r) => Number(r.attributes?.mediaTags?.includes("HIRES_LOSSLESS") ?? false);
        rows2.sort((a, b) => hi(b) - hi(a));
        for (const row of rows2) {
          if (seen.has(String(row.id)) || seen.size > 12) continue;
          seen.add(String(row.id));
          const candidate = await MediaItem.fromId(row.id);
          if (candidate?.contentType === "track" && candidate.bestQuality >= Quality.Max && candidate.tidalItem.allowStreaming !== false && candidate.tidalItem.streamReady !== false && !mediaItem.answersTo?.(candidate.servedId ?? candidate.id)) return candidate;
        }
        const next = reply.links?.meta?.nextCursor;
        if (!next || next === cursor) break;
        cursor = next;
      }
    } catch {
      issue = true;
    }
  }
  const maxItem = await mediaItem.max();
  if (!maxItem && issue) throw new Error("Recording lookup unavailable");
  if (maxItem === undefined || !isExcluded("neverUse", maxItem.id)) return maxItem;
  let bestMediaItem = mediaItem;
  for await (const isrc of mediaItem.isrcs()) {
    const candidate = await MediaItem.fromIsrc(isrc);
    if (candidate === undefined || isExcluded("neverUse", candidate.id)) continue;
    if (candidate.bestQuality > bestMediaItem.bestQuality) {
      bestMediaItem = candidate;
      if (bestMediaItem.bestQuality >= Quality.Max) break;
    }
  }
  return String(bestMediaItem.id) === String(mediaItem.id) ? undefined : bestMediaItem;
};
let searches = new Map();
let verified = new WeakSet();
let verifiedMatch = (candidate) => verified.has(candidate);
async function findReplacement(item) {
  if (isExcluded("keepVersion", item.id) || item.bestQuality >= Quality.Max) return;
  const key = String(item.id);
  const running = searches.get(key);
  if (running) return running;
  const job = (async () => {
    const original = fromRecording(item);
    const alternate = discover(item).then((candidate) => {
      if (candidate) verified.add(candidate);
      return candidate;
    });
    const hit = async (p) => {
      const found = await p;
      if (!found || isExcluded("neverUse", found.id)) throw Error("miss");
      return found;
    };
    try {
      return await Promise.any([hit(original), hit(alternate)]);
    } catch {
      return await original;
    }
  })();
  searches.set(key, job);
  try {
    return await job;
  } finally {
    searches.delete(key);
  }
}
let trackLabel = (mediaItem) => {
  const { title, version, artist, album } = mediaItem.tidalItem;
  let label = version ? `${title} (${version})` : title;
  if (artist?.name) label += ` - ${artist.name}`;
  if (album?.title) label += ` [${album.title}]`;
  return label;
};
let buttonText = {
  keepVersion: { add: "RealMAX: Keep this version", remove: "RealMAX: Allow replacing" },
  neverUse: { add: "RealMAX: Never use this version", remove: "RealMAX: Allow as replacement" }
};
let lists = ["keepVersion", "neverUse"];

function registerExclusionMenu() {
  let buttons = lists.map((list) => ({ list, button: ContextMenu.addButton(unloads) }));
  ContextMenu.onMediaItem(unloads, async ({ mediaCollection, contextMenu }) => {
    for (const { button } of buttons) button.elem?.parentElement?.parentElement?.remove();
    if (!(mediaCollection instanceof MediaItems)) return;
    const mediaItems = [];
    for await (const mediaItem of await mediaCollection.mediaItems()) {
      if (mediaItem.contentType === "track") mediaItems.push(mediaItem);
    }
    if (mediaItems.length === 0) return;
    const count = mediaItems.length > 1 ? ` (${mediaItems.length} tracks)` : "";
    for (const { list, button } of buttons) {
      const allListed = mediaItems.every(({ id }) => isExcluded(list, id));
      button.text = (allListed ? buttonText[list].remove : buttonText[list].add) + count;
      button.onClick(() => {
        for (const mediaItem of mediaItems) {
          if (allListed) delete settings[list][String(mediaItem.id)];
          else settings[list][String(mediaItem.id)] = trackLabel(mediaItem);
        }
        redux.actions["contextMenu/CLOSE"]();
      });
      await button.show(contextMenu);
    }
  });
}

export { recordingCode, isExcluded, verifiedMatch, findReplacement, registerExclusionMenu };
