// Run: pnpm exec tsx --test plugins/DiscordRPC/src/activityTextHelpers.test.ts
// Covers: activityTextHelpers.ts
import "../../../test/hooks";

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

const fakeItem = (opts: { title?: string; artists?: string[]; album?: string }): any => ({
	title: async () => opts.title,
	artists: async () => (opts.artists ?? []).map(async (name) => ({ name })),
	album: async () => (opts.album === undefined ? undefined : { title: async () => opts.album }),
});

// This file loads as CommonJS (plugin package.jsons have no "type": "module"), so no top-level await: load the code in an async describe
describe("DiscordRPC activity text", async () => {
	const { settings } = await import("../../../test/stubs/Settings");
	const { fmtStr, getStatusText } = await import("./activityTextHelpers");

	describe("fmtStr", () => {
		test("pads a one character string to Discord's 2 character minimum", () => {
			assert.equal(fmtStr("a"), "a ");
		});

		test("cuts strings of 127+ characters to 124 characters plus an ellipsis", () => {
			assert.equal(fmtStr("x".repeat(127)), "x".repeat(124) + "...");
			assert.equal(fmtStr("y".repeat(500))!.length, 127);
		});
	});

	describe("getStatusText", () => {
		beforeEach(() => {
			settings.customStatusText = "{track} by {artist}";
		});

		test("fills {track} and {artist}, joining several artists with a comma", async () => {
			assert.equal(await getStatusText(fakeItem({ title: "Song", artists: ["A", "B"] })), "Song by A, B");
		});
	});
});
