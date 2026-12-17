import { ReactiveStore } from "@luna/core";

// Keep the original RealMAX storage key and popup preference.
const settings = await ReactiveStore.getPluginStorage("RealMAX", {
  displayInfoPopups: true,
  pairs: {},
  keepVersion: {},
  neverUse: {}
});

let check = () => {};
const setCheck = (callback) => { check = callback; };
let status = "Waiting for playback";
const report = (message) => { status = message; };

export { settings, check, setCheck, status, report };
