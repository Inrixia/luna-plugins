// Run: pnpm exec tsx --test plugins/LastFM/src/LastFM.test.ts
// Covers: LastFM.ts
import "../../../test/hooks";

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, describe, test, type TestContext } from "node:test";

const md5 = (s: string) => createHash("md5").update(s, "utf8").digest("hex");

// This file loads as CommonJS (plugin package.jsons have no "type": "module"), so no top-level await: load the code in an async describe
describe("LastFM", async () => {
	const { moduleProperties } = await import("../../../test/stubs/lunaCore");
	// Read by LastFM's static initialiser
	moduleProperties.lastFmApiKey = "KEY";
	moduleProperties.lastFmSecret = "SECRET";

	const { storage } = await import("../../../test/stubs/Settings");
	const { LastFM } = await import("./LastFM");

	const requests: URLSearchParams[] = [];
	/** Answers every Last.fm request with `answer(params)`, recording the form-encoded params */
	const mockApi = (t: TestContext, answer: (params: URLSearchParams) => unknown = () => ({})) =>
		t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
			assert.equal(url, "https://ws.audioscrobbler.com/2.0/");
			assert.equal(init.method, "POST");
			assert.deepEqual(init.headers, { "Content-type": "application/x-www-form-urlencoded", "Accept-Charset": "utf-8" });
			const params = new URLSearchParams(<string>init.body);
			requests.push(params);
			return Response.json(answer(params));
		});

	beforeEach(() => {
		requests.length = 0;
		storage.session = { name: "user", key: "SK", subscriber: 0 };
	});

	describe("requests", () => {
		test("scrobble sends the options with method, api key, session key, json format and a signature", async (t) => {
			mockApi(t);
			await LastFM.scrobble({ track: "Song", artist: "Artist", timestamp: "100" });
			const params = Object.fromEntries(requests[0]);
			const sig = md5("api_keyKEY" + "artistArtist" + "methodtrack.scrobble" + "skSK" + "timestamp100" + "trackSong" + "SECRET");
			assert.deepEqual(params, {
				track: "Song",
				artist: "Artist",
				timestamp: "100",
				sk: "SK",
				method: "track.scrobble",
				api_key: "KEY",
				format: "json",
				api_sig: sig,
			});
		});

		test("signs the params sorted by key, leaving out format", async (t) => {
			mockApi(t);
			await LastFM.updateNowPlaying({ track: "T", artist: "A", album: "Al", albumArtist: "AA", duration: "200", trackNumber: "4" });
			const params = requests[0];
			const signed = [...params.keys()]
				.filter((key) => key !== "format" && key !== "api_sig")
				.sort()
				.map((key) => key + params.get(key))
				.join("");
			assert.equal(params.get("api_sig"), md5(signed + "SECRET"));
			assert.equal(params.get("method"), "track.updateNowPlaying");
		});

		test("replaces Unicode hyphens with '-' in track, artist, album and album artist, but not dashes or other fields", async (t) => {
			mockApi(t);
			await LastFM.updateNowPlaying({
				track: "Re‐Make",
				artist: "Jay‑Z",
				album: "A – B",
				albumArtist: "x‐y",
				context: "c‐d",
			});
			const params = requests[0];
			assert.equal(params.get("track"), "Re-Make");
			assert.equal(params.get("artist"), "Jay-Z");
			assert.equal(params.get("album"), "A – B");
			assert.equal(params.get("albumArtist"), "x-y");
			assert.equal(params.get("context"), "c‐d");
		});

		test("rejects with Last.fm's message when the response has one", async (t) => {
			mockApi(t, () => ({ error: 9, message: "Invalid session key" }));
			await assert.rejects(LastFM.scrobble({ track: "T", artist: "A", timestamp: "1" }), /Invalid session key/);
		});
	});
});
