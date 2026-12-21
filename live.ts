// Live tokens/s: the streaming rate estimated from Durable's `pi.live` partial answer, and the response samples of a
// conversation's committed entries (each assistant message carries its output tokens and duration).

import type { AssistantMessage, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { isMeasurableSample, type SpeedSample } from "./state.ts";

/** pi-ai's characters per token (`utils/estimate.ts`), as the transcript's context estimate counts them. */
export const CHARS_PER_TOKEN = 3.5;

/** A streaming sample: when it was taken (epoch ms) and the output tokens reached so far. */
export type LiveSample = { readonly at: number; readonly tokens: number };

/** The characters of an assistant message's content: its text, its thinking, and a tool call's name and arguments. */
export function contentChars(message: { readonly content: readonly unknown[] }): number {
	let chars = 0;
	for (const part of message.content) {
		if (typeof part !== "object" || part === null) continue;
		const block = part as { type?: unknown; text?: unknown; thinking?: unknown; name?: unknown; arguments?: unknown };
		if (block.type === "text" && typeof block.text === "string") chars += block.text.length;
		else if (block.type === "thinking" && typeof block.thinking === "string") chars += block.thinking.length;
		else if (block.type === "toolCall") {
			if (typeof block.name === "string") chars += block.name.length;
			chars += jsonLength(block.arguments);
		}
	}
	return chars;
}

/** The JSON length of a tool call's arguments (0 when it can't be serialized). */
function jsonLength(value: unknown): number {
	try {
		return (JSON.stringify(value) ?? "undefined").length;
	} catch {
		return 0;
	}
}

/**
 * The output tokens of a streaming message: the estimate from its content, or the provider's reported count when that
 * is larger. A partial message may report a placeholder count (1) until the response ends, so the estimate leads while
 * text streams.
 */
export function liveTokens(message: Pick<AssistantMessage, "content" | "usage">): number {
	const estimated = Math.ceil(contentChars(message) / CHARS_PER_TOKEN);
	const reported = message.usage?.output ?? 0;
	return Number.isFinite(reported) && reported > estimated ? reported : estimated;
}

/**
 * Appends `sample` to `samples`, keeping the newest `windowMs` plus the sample before it (the rate's start). Samples
 * with a time before the last one are ignored (a clock step backwards).
 */
export function appendSample(samples: readonly LiveSample[], sample: LiveSample, windowMs = 2500): LiveSample[] {
	const last = samples[samples.length - 1];
	if (last !== undefined && sample.at < last.at) return [...samples];
	const next = [...samples, sample];
	while (next.length > 2 && sample.at - next[0]!.at > windowMs) next.shift();
	return next;
}

/**
 * The streaming rate of `samples` over the newest `windowMs` (tokens per second), `undefined` with fewer than two
 * samples or no time between them. `now` past the last sample makes a stalled stream's rate fall (its tokens haven't
 * grown since).
 */
export function liveRate(samples: readonly LiveSample[], windowMs = 2000, now?: number): number | undefined {
	if (samples.length < 2) return undefined;
	const last = samples[samples.length - 1]!;
	const end = now !== undefined && now > last.at ? now : last.at;
	let first = samples[samples.length - 2]!;
	for (let index = samples.length - 2; index >= 0; index--) {
		const sample = samples[index]!;
		if (end - sample.at > windowMs) break;
		first = sample;
	}
	const elapsed = end - first.at;
	if (!(elapsed > 0)) return undefined;
	const rate = (last.tokens - first.tokens) / (elapsed / 1000);
	return Number.isFinite(rate) && rate >= 0 ? rate : undefined;
}

/** How many of `segments` the speed bar fills for `tps` (full at `max`). */
export function barSegments(tps: number, segments: number, max: number): number {
	if (!Number.isFinite(tps) || tps <= 0 || !(max > 0)) return 0;
	const ratio = Math.max(0, Math.min(1, tps / max));
	return Math.round(ratio * segments);
}

/** A committed assistant response with the time its message was requested. */
export type ResponseSample = SpeedSample & { readonly timestamp: number };

/** The measurable assistant responses in `entries`, oldest first. */
export function responsesOf(entries: readonly EntryRecord[]): ResponseSample[] {
	const responses: ResponseSample[] = [];
	for (const entry of entries) {
		for (const message of entry.model ?? []) {
			if (message.role !== "assistant") continue;
			const sample: ResponseSample = {
				timestamp: message.timestamp,
				output: message.usage?.output ?? 0,
				durationMs: message.durationMs ?? 0,
				stopReason: message.stopReason,
			};
			if (isMeasurableSample(sample)) responses.push(sample);
		}
	}
	return responses;
}
