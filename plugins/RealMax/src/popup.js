import { MediaItem, PlayState } from "@luna/lib";
import { unloads } from "./index.safe";
import { settings } from "./storage.js";

let element;
let hide;
let disposed = false;
function position() {
  if (!element) return;
  const bar = document.getElementById("progressBar");
  const r = bar?.getBoundingClientRect();
  const anchored = r && r.width > 30 && r.top > 100 && r.top <= innerHeight;
  const half = element.offsetWidth / 2 + 8;
  const centre = anchored ? r.left + r.width / 2 : innerWidth / 2;
  element.style.left = Math.max(half, Math.min(innerWidth - half, centre)) + "px";
  let bottom = anchored ? innerHeight - r.top + 84 : 116;
  if (anchored) {
    for (let node = bar?.parentElement; node && node !== document.body; node = node.parentElement) {
      const panel = node.getBoundingClientRect();
      if (panel.height >= 60 && panel.height <= 180 && panel.bottom >= innerHeight - 4 && panel.top <= r.top && panel.width >= r.width) {
        bottom = Math.max(bottom, innerHeight - panel.top + 14);
      }
    }
  }
  element.style.bottom = Math.max(0, Math.min(bottom, innerHeight - element.offsetHeight - 8)) + "px";
}
function closePopup() {
  clearTimeout(hide);
  element?.remove();
  element = undefined;
  if (typeof window !== "undefined") window.removeEventListener("resize", position);
}
function popup(title, detail, preview = false) {
  if (disposed || !preview && !settings.displayInfoPopups || typeof document === "undefined" || !document.body) return;
  closePopup();
  const box = document.createElement("div");
  element = box;
  box.id = "realmax-lunar-toast";
  box.setAttribute("role", "status");
  box.setAttribute("aria-live", "polite");
  box.style.cssText = "position:fixed;z-index:2147483646;pointer-events:none;transform:translateX(-50%);display:flex;align-items:center;gap:13px;box-sizing:border-box;width:max-content;max-width:min(520px,calc(100vw - 24px));background:rgba(20,22,26,.98);color:#fff;border:1px solid #ffffff24;box-shadow:0 6px 22px #0006;border-radius:12px;padding:12px 18px;font:14px/1.35 system-ui,sans-serif;text-align:left";
  const brand = document.createElement("span");
  brand.style.cssText = "color:#ffda58;font-weight:750;font-size:13px;border-right:1px solid #ffffff35;padding-right:13px;white-space:nowrap";
  brand.textContent = "RealMAX";
  const content = document.createElement("div");
  content.style.minWidth = "0";
  for (const [i, str] of [title, detail].entries()) {
    const line = document.createElement("div");
    line.style.cssText = "text-overflow:ellipsis;white-space:nowrap;overflow:hidden;" + (i ? "font-size:13px;color:#d2d6dc;margin-top:2px" : "font-weight:650;color:white");
    line.textContent = str;
    content.append(line);
  }
  box.append(brand, content);
  (document.fullscreenElement ?? document.body).append(box);
  position();
  window.addEventListener("resize", position);
  // Animate opacity only; no frame loop, layout changes or playback hooks.
  if (typeof box.animate === "function" && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    box.animate([
      { opacity: 0, offset: 0, easing: "ease-out" },
      { opacity: 1, offset: 180 / 5200 },
      { opacity: 1, offset: 4900 / 5200, easing: "ease-in" },
      { opacity: 0, offset: 1 }
    ], { duration: 5200, fill: "both" });
  }
  hide = setTimeout(closePopup, 5200);
}
let notices = new Map();
let displaying;
let lastText = "";
let reading = (p) => {
  const q = p?.actualAudioQuality ?? p?.audioQuality;
  const spec = [p?.bitDepth && p.bitDepth + " bit", p?.sampleRate && p.sampleRate / 1e3 + " kHz"].filter(Boolean).join(" / ");
  const label = { HI_RES_LOSSLESS: "HiRes", HI_RES: "HiRes", LOSSLESS: "High", HIGH: "Low", LOW: "Low" }[q];
  return [label, spec].filter(Boolean).join(" \xB7 ");
};
function announce(source, target, item, uid) {
  if (!settings.displayInfoPopups || disposed) return;
  const id = String(target);
  const ctx = PlayState.playbackContext;
  const n = {
    source: String(source),
    target: id,
    at: Date.now(),
    uid,
    title: item?.tidalItem.title || "",
    from: String(ctx?.actualProductId) === String(source) && reading(ctx) || item?.bestQuality?.name || ""
  };
  notices.set(uid ? "slot:" + uid : "id:" + id, n);
  while (notices.size > 32) notices.delete(notices.keys().next().value);
  if (!n.title) void MediaItem.fromId(source).then((track) => {
    n.title = track?.tidalItem.title ?? "";
    if (!n.from) n.from = track?.bestQuality?.name || "";
  }).catch(() => {
  });
}
function updateNotice(slot, ctx) {
  if (!settings.displayInfoPopups || disposed) {
    notices.clear();
    displaying = undefined;
    return;
  }
  const id = String(slot.mediaItemId);
  if (displaying && displaying.target !== id) {
    displaying = undefined;
    closePopup();
  }
  const key = notices.has("slot:" + slot.uid) ? "slot:" + slot.uid : "id:" + id;
  const pending2 = notices.get(key);
  if (pending2 && pending2.target === id && String(ctx?.actualProductId) === id) {
    notices.delete(key);
    if (!pending2.uid && Date.now() - pending2.at > 3e4) return;
    displaying = pending2;
    displaying.at = Date.now();
    lastText = "";
  }
  if (!displaying || displaying.target !== id || Date.now() - displaying.at > 4800 || String(ctx?.actualProductId) !== id) return;
  const to = reading(ctx);
  const detail = to ? (displaying.from ? displaying.from + " \u2192 " : "Now playing \xB7 ") + to : "Switched release \xB7 " + displaying.source + " \u2192 " + id;
  const title = displaying.title || "Playing alternate release";
  if (title + detail !== lastText) {
    popup(title, detail);
    lastText = title + detail;
  }
}
unloads.add(() => {
  disposed = true;
  notices.clear();
  closePopup();
});

export { popup, closePopup, announce, updateNotice };
