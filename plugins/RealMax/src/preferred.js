import { PlayState } from "@luna/lib";
import { unloads } from "./index.safe";
import { settings } from "./storage.js";
import { electronMode } from "./client.js";

function preferred(id) {
  const key = String(id);
  const target = settings.pairs[key];
  if (!target || target === key || key in settings.keepVersion || target in settings.neverUse) return;
  return target;
}
function asId(id, target) {
  return typeof id === "number" ? Number(target) : target;
}
let serial = 0;
unloads.add(() => {
  serial++;
});
async function playRelease(target, auto = false) {
  const token = ++serial;
  const q = PlayState.playQueue;
  const idx = q.currentIndex;
  const current = q.elements[idx];
  if (!current) throw Error("Start the original track first.");
  if (String(PlayState.playbackContext?.actualProductId) === target) return;
  if (String(q.elements[idx + 1]?.mediaItemId) !== target)
    PlayState.playNext(asId(current.mediaItemId, target));
  for (let tries = 0; tries < 50; tries++) {
    if (token !== serial) return;
    const now = PlayState.playQueue;
    const entry = now.elements[now.currentIndex];
    if (String(entry?.mediaItemId) === target && now.currentIndex !== idx) return;
    if (now.currentIndex !== idx || entry?.uid !== current.uid || entry?.mediaItemId !== current.mediaItemId || auto && PlayState.playbackControls.desiredPlaybackState !== "PLAYING" && PlayState.playbackControls.playbackState !== "PLAYING") return;
    if (String(now.elements[idx + 1]?.mediaItemId) === target) {
      if (electronMode) {
        await PlayState.next();
        if (token !== serial) return;
        const live = PlayState.playQueue;
        if (String(live.elements[live.currentIndex]?.mediaItemId) !== target) return;
        await PlayState.play();
      } else {
        PlayState.next();
        PlayState.play();
      }
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw Error("Player did not queue " + target + ". No skip performed.");
}

export { preferred, asId, playRelease };
