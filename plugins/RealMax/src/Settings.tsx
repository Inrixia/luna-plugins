import React from "react";
import { MediaItem, PlayState, redux } from "@luna/lib";
import { LunaSetting, LunaSettings, LunaSwitchSetting, LunaTrashButton } from "@luna/ui";
import { settings, status, check } from "./storage.js";
import { clientName } from "./client.js";
import { parseId, format, verify } from "./verify.js";
import { popup, closePopup } from "./popup.js";

type ExclusionList = "keepVersion" | "neverUse";
const inputStyle = { background: "#24242a", color: "#fff", padding: 10, border: "1px solid #888", borderRadius: 6 };

const Pair = () => {
  const [source, setSource] = React.useState("");
  const [target, setTarget] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [live, setLive] = React.useState("");
  React.useEffect(() => {
    function refresh() {
      try {
        const context = PlayState.playbackContext;
        const state = redux.store.getState() as { settings?: { quality?: { streaming?: string } } };
        const quality = state.settings?.quality?.streaming;
        setLive("Player " + (context?.actualProductId ?? "idle") + " • " + format(context) + "\nStreaming setting • " + (quality ?? "unknown"));
      } catch {
        setLive("Waiting for player");
      }
    }
    refresh();
    const timer = setInterval(refresh, 400);
    return () => clearInterval(timer);
  }, []);
  async function save() {
    const a = parseId(source), b = parseId(target);
    if (!a || !b || a === b) return setNote("Enter two different TIDAL track links or IDs.");
    if (settings.pairs[b] || Object.values(settings.pairs).includes(a)) return setNote("Remove the overlapping pair first.");
    if (settings.keepVersion[a] || settings.neverUse[b]) return setNote("Remove that track from your exclusions first.");
    setBusy(true);
    setNote("Checking both releases…");
    try {
      const [original, alternate] = await Promise.all([MediaItem.fromId(a), MediaItem.fromId(b)]);
      if (original?.contentType !== "track" || alternate?.contentType !== "track") return setNote("One of the tracks could not be loaded.");
      const quality = await verify(b);
      settings.pairs[a] = b;
      setNote("Saved " + original.tidalItem.title + " → " + alternate.tidalItem.title + " • " + quality + ". Play the original again.");
    } catch (error) {
      setNote(String(error).slice(0, 150));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div style={{ display: "grid", gap: 8, padding: 10 }}>
      <div style={{ whiteSpace: "pre-wrap" }}>{live}</div>
      <strong>Preferred releases</strong>
      <input style={inputStyle} aria-label="Original track" placeholder="Original track link or ID" value={source} onChange={(event) => setSource(event.target.value)} />
      <input style={inputStyle} aria-label="HiRes track" placeholder="HiRes track link or ID" value={target} onChange={(event) => setTarget(event.target.value)} />
      <button style={inputStyle} disabled={busy} onClick={save}>Verify and save pair</button>
      <div>{note}</div>
      {Object.entries(settings.pairs as Record<string, string>).map(([a, b]) => (
        <button style={inputStyle} key={a} onClick={() => { delete settings.pairs[a]; setSource(a); setNote("Removed " + a); }}>
          Remove {a} → {b}
        </button>
      ))}
    </div>
  );
};

const TrackList = ({ list, title, desc }: { list: ExclusionList; title: string; desc: string }) => {
  const [tracks, setTracks] = React.useState<Record<string, string>>(() => ({ ...settings[list] }));
  const ids = Object.keys(tracks);
  return (
    <LunaSetting title={title} desc={ids.length === 0 ? desc + ". Empty, add tracks from their context menu." : desc} direction="column" alignItems="stretch">
      <div style={{ display: "flex", flexDirection: "column" }}>
        {ids.map((id) => (
          <div key={id} style={{ display: "flex", alignItems: "center" }}>
            <span style={{ flexGrow: 1 }}>{tracks[id]}</span>
            <LunaTrashButton title="Remove" onClick={() => { delete settings[list][id]; setTracks({ ...settings[list] }); }} />
          </div>
        ))}
      </div>
    </LunaSetting>
  );
};

export const Settings = () => {
  const [message, setMessage] = React.useState(status);
  React.useEffect(() => {
    const handle = setInterval(() => setMessage(status), 400);
    return () => clearInterval(handle);
  }, []);
  const [displayInfoPopups, setDisplayInfoPopups] = React.useState(settings.displayInfoPopups);
  return (
    <LunaSettings>
      <div style={{ padding: 10, whiteSpace: "pre-wrap" }}>RealMAX • {clientName}<br />{message}</div>
      <button type="button" style={{ color: "#101010", background: "#eee", padding: "8px 14px", borderRadius: 6, cursor: "pointer" }} onClick={() => check()}>Check &amp; play higher quality</button>
      <Pair />
      <LunaSwitchSetting title="Display info popups" desc="Show the track and audio quality above the seek bar when playback switches" checked={displayInfoPopups} onChange={(_, checked) => {
        setDisplayInfoPopups(settings.displayInfoPopups = checked);
        if (!checked) closePopup();
      }} />
      <button type="button" style={{ padding: 8, borderRadius: 6, cursor: "pointer" }} onClick={() => popup("RealMAX preview", "High → HiRes · 24 bit / 96 kHz", true)}>Preview popup</button>
      <TrackList list="keepVersion" title="Kept versions" desc="RealMAX never replaces these tracks" />
      <TrackList list="neverUse" title="Never used versions" desc="RealMAX never picks these tracks as a replacement" />
    </LunaSettings>
  );
};
