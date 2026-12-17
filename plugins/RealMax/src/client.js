import * as LunaCore from "@luna/core";
import * as LunaLib from "@luna/lib";
import { unloads } from "./index.safe";

// Rust exposes saga-put interceptors; Electron exposes Playlist.create and
// accepts a boolean `once` as intercept's fourth argument. Never pass a
// truthy options object to Electron. Prefer explicit Rust capability.
const electronMode = !LunaCore.putInterceptors && typeof LunaLib.Playlist?.create === "function";
const clientName = electronMode ? "Electron" : "Lunar";

// Rust supports saga-put interception. Electron's fourth parameter means once.
function interceptPlayback(types, callback) {
  return electronMode ? LunaLib.redux.intercept(types, unloads, callback) : LunaLib.redux.intercept(types, unloads, callback, { sagaPuts: true });
}

export { electronMode, clientName, interceptPlayback };
