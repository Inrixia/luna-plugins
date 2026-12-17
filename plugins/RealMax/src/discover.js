import { MediaItem, TidalApi, Quality, redux } from "@luna/lib";
import { settings } from "./storage.js";
import { isHD } from "./verify.js";

let norm = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[’‘']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
let clean = (s) => norm(s).replace(/(?:^| )(?:\d{4} )?(?:digital(?:ly)? )?remaster(?:ed)?(?: \d{4})?$/, "").trim();
let lead = (t) => t?.artist ?? t?.artists?.[0];
let artistMatches = (a, b) => {
  const x = lead(a), y = lead(b);
  return x?.id && y?.id ? String(x.id) === String(y.id) : Boolean(norm(x?.name) && norm(x.name) === norm(y?.name));
};
let tagged = (t) => t?.mediaMetadata?.tags?.includes("HIRES_LOSSLESS") || t?.audioQuality === "HI_RES_LOSSLESS";
let playable = (t) => t && t.streamReady !== false && t.allowStreaming !== false && t.type !== "video" && t.contentType !== "video";
function sameSong(a, b) {
  if (!playable(b) || !artistMatches(a, b) || !clean(a.title)) return false;
  const aligned = Boolean(a.album?.title && b.album?.title && a.album?.id && b.album?.id && String(a.album.id) !== String(b.album.id) && albumName(a.album.title) === albumName(b.album.title) && Number(a.trackNumber) > 0 && Number(a.trackNumber) === Number(b.trackNumber) && Number(a.volumeNumber ?? 1) === Number(b.volumeNumber ?? 1));
  const name = (v) => aligned ? clean(v).replace(/(?:^| )hidden track$/, "").trim() : clean(v);
  if (!name(a.title) || name(a.title) !== name(b.title) || name(a.version) !== name(b.version) || Boolean(a.explicit) !== Boolean(b.explicit)) return false;
  const tolerance = aligned ? Math.min(8, Math.max(2, Math.min(a.duration, b.duration) * 0.025)) : 2;
  if (!(a.duration > 0 && b.duration > 0 && Math.abs(a.duration - b.duration) <= tolerance)) return false;
  const kind = (t) => norm(t.album?.title).match(/\b(live|acoustic|demo|karaoke|instrumental|remix|unplugged|rehearsal)\b/g)?.join(" ") ?? "";
  return kind(a) === kind(b);
}
let deadline = async (p, ms = 3100) => {
  let handle;
  try {
    return await Promise.race([p, new Promise((resolve) => {
      handle = setTimeout(() => resolve(undefined), ms);
    })]);
  } catch {
    return;
  } finally {
    clearTimeout(handle);
  }
};
let rows = (page) => (page?.rows ?? []).flatMap((r) => r.modules ?? []);
let unpack = (r) => r?.item ?? r?.data ?? r;
let albumName = (s) => clean(s).replace(/ (?:super )?(?:deluxe|expanded|anniversary|special)(?: edition| version)?$/, "");
// Learned catalogue relationships only; no hard-coded album IDs.
const editions = new Map();
function rememberEdition(a, b) {
  const x = a?.album, y = b?.album;
  if (!x?.id || !y?.id || String(x.id) === String(y.id) || !x.title || !y.title || albumName(x.title) !== albumName(y.title) || !sameSong(a, b)) return;
  editions.set(String(x.id), String(y.id));
  if (editions.size > 150) editions.delete(editions.keys().next().value);
}
async function discover(item) {
  const t = item.tidalItem;
  if (!lead(t)?.name || !t.title || !t.duration || !TidalApi?.fetch) return;
  const session = redux.store?.getState()?.session;
  if (!session?.countryCode) return;
  const base = { countryCode: session.countryCode, deviceType: "DESKTOP", locale: "en_US" };
  const get = (path, args) => deadline(TidalApi.fetch(path + "?" + new URLSearchParams({ ...base, ...args })));
  const page = (id) => get("https://desktop.tidal.com/v1/pages/album", { albumId: String(id) });
  const search = (query2, types) => get("https://api.tidal.com/v2/search/", {
    query: query2,
    types,
    limit: "50",
    offset: "0",
    platform: "DESKTOP",
    includeContributors: "true",
    includeDidYouMean: "true",
    includeUserPlaylists: "true",
    supportsUserData: "true"
  });
  const candidates = new Map();
  function add(row) {
    const b = unpack(row);
    if (!b?.id || String(b.id) === String(item.id) || String(b.id) === String(t.id) || b.id in settings.neverUse || !sameSong(t, b)) return;
    candidates.set(String(b.id), b);
  }
  const artist = lead(t).name;
  const album = t.album;
  const query = artist + " " + t.title;
  const check2 = async (candidate) => {
    const id = String(candidate.id);
    const found = await deadline(MediaItem.fromId(candidate.id), 2400);
    if (!found || found.contentType !== "track" || !playable(found.tidalItem) || item.answersTo?.(found.servedId ?? found.id) || id in settings.neverUse) return;
    if (!sameSong(t, { ...candidate, ...found.tidalItem })) return;
    const pbi = await deadline(Promise.resolve().then(() => TidalApi.playbackInfo(candidate.id, "HI_RES_LOSSLESS")), 2300);
    if (pbi && (!isHD(pbi) || pbi.trackId && String(pbi.trackId) !== id)) return;
    if (!pbi && !tagged(candidate) && found.bestQuality < Quality.Max) return;
    return found;
  };
  const tracksFrom = async (b) => {
    const result = [];
    const albumPage = await page(String(b.id));
    for (const m of rows(albumPage)) {
      if (m.type !== "ALBUM_ITEMS") continue;
      for (const entry of m.pagedList?.items ?? []) {
        if (String(entry?.type).toLowerCase() === "video") continue;
        const r = unpack(entry);
        if (!r?.id) continue;
        result.push({ ...r, album: { ...b, ...r.album, id: b.id } });
      }
    }
    return result;
  };
  const known = album?.id && editions.get(String(album.id));
  if (known && known !== String(album?.id)) {
    const entries = await tracksFrom({ id: known, title: album.title });
    const match = entries.find((row) => sameSong(t, row) && !(row.id in settings.neverUse) && Number(row.trackNumber) > 0 && Number(row.trackNumber) === Number(t.trackNumber));
    if (match) {
      const found = await check2(match);
      if (found) return found;
    }
  }
  async function tracks() {
    let hits = await search(query, "TRACKS");
    if (!hits?.tracks?.items?.length) hits = await get("https://desktop.tidal.com/v1/search/tracks", { query, limit: "50", offset: "0" });
    for (const hit of hits?.tracks?.items ?? hits?.items ?? []) add(hit);
  }
  async function albums() {
    if (!album?.id || !album.title) return;
    const [first, hits] = await Promise.all([page(String(album.id)), search(artist + " " + albumName(album.title), "ALBUMS")]);
    const versions = new Map();
    function collect(entry, linked = false) {
      const b = unpack(entry);
      if (!b?.id || String(b.id) === String(album.id) || !playable(b)) return;
      if (!linked && (!artistMatches(t, b) || albumName(b.title) !== albumName(album.title))) return;
      versions.set(String(b.id), b);
    }
    for (const m of rows(first)) if (m.type === "ALBUM_LIST" && /other versions|other editions/i.test(m.title))
      for (const e of m.pagedList?.items ?? []) collect(e, true);
    for (const b of hits?.albums?.items ?? []) collect(b);
    const top = Array.from(versions.values()).sort((a, b) => Number(!!tagged(b)) - Number(!!tagged(a))).slice(0, 4);
    await Promise.all(top.map(async (b) => {
      for (const entry of await tracksFrom(b)) add(entry);
    }));
  }
  await Promise.allSettled([tracks(), albums()]);
  const score = (x) => Number(!!tagged(x)) * 16 + Number(albumName(x.album?.title) === albumName(album?.title)) * 8 + Number(t.duration === x.duration) * 2 + Number(x.trackNumber === t.trackNumber);
  const sorted = Array.from(candidates.values()).sort((a, b) => score(b) - score(a)).slice(0, 6);
  for (let i = 0; i < sorted.length; i += 2) {
    const pair = await Promise.all(sorted.slice(i, i + 2).map(check2));
    const hit = pair.find(Boolean);
    if (hit) {
      rememberEdition(t, hit.tidalItem);
      return hit;
    }
  }
}

export { discover, rememberEdition, sameSong };
