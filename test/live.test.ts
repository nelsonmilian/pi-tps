import assert from "node:assert/strict";
import test from "node:test";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import {
	appendSample,
	barSegments,
	CHARS_PER_TOKEN,
	contentChars,
	liveRate,
	liveTokens,
	responsesOf,
} from "../live.ts";

test("contentChars counts text, thinking and tool calls", () => {
	assert.equal(
		contentChars({
			content: [
				{ type: "text", text: "hello" },
				{ type: "thinking", thinking: "1234" },
				{ type: "toolCall", name: "read", arguments: { path: "a" } },
			],
		}),
		5 + 4 + 4 + JSON.stringify({ path: "a" }).length,
	);
	assert.equal(contentChars({ content: [] }), 0);
});

test("liveTokens estimates from content until the provider reports a larger count", () => {
	const content = [{ type: "text", text: "x".repeat(35) }];
	const estimate = Math.ceil(35 / CHARS_PER_TOKEN);
	assert.equal(liveTokens({ content, usage: { output: 0 } } as never), estimate);
	// A streaming partial can report a placeholder count (1) while the text is already long.
	assert.equal(liveTokens({ content, usage: { output: 1 } } as never), estimate);
	assert.equal(liveTokens({ content, usage: { output: 50 } } as never), 50);
});

test("appendSample trims samples older than the window, keeping two", () => {
	let samples = appendSample([], { at: 0, tokens: 0 });
	samples = appendSample(samples, { at: 1000, tokens: 50 });
	samples = appendSample(samples, { at: 2000, tokens: 100 });
	samples = appendSample(samples, { at: 3000, tokens: 200 }, 2500);
	assert.deepEqual(samples, [
		{ at: 1000, tokens: 50 },
		{ at: 2000, tokens: 100 },
		{ at: 3000, tokens: 200 },
	]);
	// Two samples are always kept even when the window is shorter than their gap.
	const later = appendSample(samples, { at: 9000, tokens: 300 }, 2500);
	assert.deepEqual(later, [
		{ at: 3000, tokens: 200 },
		{ at: 9000, tokens: 300 },
	]);
	// A sample before the last one is ignored.
	assert.deepEqual(appendSample(later, { at: 5000, tokens: 1 }), later);
});

test("liveRate measures tokens per second over the rolling window", () => {
	assert.equal(liveRate([]), undefined);
	assert.equal(liveRate([{ at: 0, tokens: 10 }]), undefined);
	assert.equal(
		liveRate([
			{ at: 0, tokens: 0 },
			{ at: 1000, tokens: 100 },
		]),
		100,
	);
	// Only the newest window counts: the slow start is dropped.
	const samples = [
		{ at: 0, tokens: 0 },
		{ at: 1000, tokens: 10 },
		{ at: 2000, tokens: 110 },
		{ at: 3000, tokens: 310 },
	];
	assert.equal(liveRate(samples, 2000), 150);
	// A stalled stream falls as time passes.
	assert.ok((liveRate(samples, 2000, 4000) ?? 0) < 150);
});

test("barSegments fills a rounded share of the bar", () => {
	assert.equal(barSegments(0, 12, 1200), 0);
	assert.equal(barSegments(600, 12, 1200), 6);
	assert.equal(barSegments(1200, 12, 1200), 12);
	assert.equal(barSegments(5000, 12, 1200), 12);
	assert.equal(barSegments(Number.NaN, 12, 1200), 0);
});

test("responsesOf reads measurable assistant responses from entries", () => {
	const entries = [
		{ kind: "user", model: [{ role: "user", content: "hi" }] },
		{
			kind: "assistant",
			model: [{ role: "assistant", timestamp: 100, durationMs: 1000, stopReason: "stop", usage: { output: 200 } }],
		},
		{
			kind: "assistant",
			model: [{ role: "assistant", timestamp: 200, durationMs: 500, stopReason: "error", usage: { output: 100 } }],
		},
		{
			kind: "assistant",
			model: [{ role: "assistant", timestamp: 300, durationMs: 0, stopReason: "stop", usage: { output: 100 } }],
		},
		{
			kind: "assistant",
			model: [
				{ role: "assistant", timestamp: 400, durationMs: 2000, stopReason: "toolUse", usage: { output: 400 } },
			],
		},
	] as unknown as EntryRecord[];
	assert.deepEqual(responsesOf(entries), [
		{ timestamp: 100, output: 200, durationMs: 1000, stopReason: "stop" },
		{ timestamp: 400, output: 400, durationMs: 2000, stopReason: "toolUse" },
	]);
});
