import { TidalApi } from "@luna/lib";

function parseId(text) {
  const entry = text.trim();
  if (/^[1-9]\d{0,14}$/.test(entry)) return entry;
  try {
    const url = new URL(entry);
    if (!["tidal.com", "listen.tidal.com", "www.tidal.com"].includes(url.hostname)) return;
    return url.pathname.match(/\/tracks?\/(?:[^/]+\/)?([1-9]\d{0,14})(?:\/u)?\/?$/)?.[1];
  } catch {
    return;
  }
}
let isHD = (info) => info && (Number(info.bitDepth) > 16 || Number(info.sampleRate) > 44100 || info.audioQuality === "HI_RES_LOSSLESS" && info.bitDepth == null && info.sampleRate == null);
function format(info) {
  if (!info) return "unavailable";
  return [
    info.actualAudioQuality ?? info.audioQuality,
    info.bitDepth && info.bitDepth + " bit",
    info.sampleRate && info.sampleRate / 1e3 + " kHz"
  ].filter(Boolean).join(" \u2022 ") || "unknown";
}
async function verify(id) {
  const response = await TidalApi.playbackInfo(id, "HI_RES_LOSSLESS");
  if (!response) throw new Error("No Max playback information for " + id);
  if (!isHD(response)) throw new Error("TIDAL returned " + format(response) + " for " + id + " at Max.");
  return format(response);
}

export { parseId, isHD, format, verify };
