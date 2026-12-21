import assert from "node:assert/strict";
import test from "node:test";
import { aggregateSpeeds, initialState, type MachineState, type SpeedEvent, transition } from "../state.ts";

function run(events: SpeedEvent[], state: MachineState = initialState()) {
	let last: ReturnType<typeof transition> | undefined;
	for (const event of events) {
		last = transition(state, event);
		state = last.state;
	}
	return { state, last };
}

test("full lifecycle computes end-to-end and decode speed", () => {
	const { state, last } = run([
		{ type: "request_started", at: 100 },
		{ type: "response_started", at: 150 },
		{ type: "delta", at: 200 },
		{ type: "delta", at: 300 },
		{ type: "response_ended", at: 600, output: 400, durationMs: 500 },
	]);
	assert.equal(last?.kind, "measured");
	assert.equal(state.phase.kind, "idle");
	assert.deepEqual(state.last, {
		output: 400,
		durationMs: 500,
		totalTps: 800,
		ttftMs: 100,
		decodeMs: 400,
		decodeTps: 1000,
	});
});

test("delta without response_started still records ttft", () => {
	const { state } = run([
		{ type: "request_started", at: 100 },
		{ type: "delta", at: 180 },
		{ type: "response_ended", at: 380, output: 100, durationMs: 280 },
	]);
	assert.equal(state.last?.ttftMs, 80);
	assert.equal(state.last?.decodeMs, 200);
	assert.equal(state.last?.decodeTps, 500);
});

test("later deltas do not move firstDeltaAt", () => {
	const { state } = run([
		{ type: "request_started", at: 100 },
		{ type: "delta", at: 150 },
		{ type: "delta", at: 900 },
		{ type: "response_ended", at: 1000, output: 200, durationMs: 900 },
	]);
	assert.equal(state.last?.ttftMs, 50);
	assert.equal(state.last?.decodeMs, 850);
});

test("response_started after streaming is ignored", () => {
	const { state, last } = run([
		{ type: "request_started", at: 100 },
		{ type: "delta", at: 150 },
		{ type: "response_started", at: 200 },
	]);
	assert.equal(last?.kind, "updated");
	assert.equal(state.phase.kind, "streaming");
});

test("request_started while headers or streaming is ignored", () => {
	const { state } = run([
		{ type: "request_started", at: 100 },
		{ type: "response_started", at: 150 },
		{ type: "request_started", at: 200 },
		{ type: "delta", at: 220 },
		{ type: "request_started", at: 300 },
		{ type: "response_ended", at: 500, output: 100, durationMs: 400 },
	]);
	assert.equal(state.last?.ttftMs, 120);
	assert.equal(state.last?.decodeMs, 280);
	assert.ok(Math.abs((state.last?.decodeTps ?? 0) - 100 / 0.28) < 1e-9);
});

test("a new request after completion resets the phase", () => {
	const { state } = run([
		{ type: "request_started", at: 100 },
		{ type: "response_started", at: 150 },
		{ type: "delta", at: 200 },
		{ type: "response_ended", at: 600, output: 100, durationMs: 500 },
		{ type: "request_started", at: 1000 },
		{ type: "response_started", at: 1100 },
		{ type: "delta", at: 1200 },
		{ type: "response_ended", at: 1300, output: 100, durationMs: 300 },
	]);
	assert.equal(state.last?.ttftMs, 200);
	assert.equal(state.last?.decodeMs, 100);
	assert.equal(state.last?.decodeTps, 1000);
});

test("error, aborted, deferred, and pending responses are unmeasured and keep the last result", () => {
	const prior = run([
		{ type: "request_started", at: 100 },
		{ type: "response_started", at: 150 },
		{ type: "response_ended", at: 300, output: 50, durationMs: 200 },
	]).state;

	for (const stopReason of ["error", "aborted", "deferred", "pending"] as const) {
		const result = transition(
			{ ...prior, phase: { kind: "requested", requestStartedAt: 400 } },
			{ type: "response_ended", at: 500, output: 50, durationMs: 100, stopReason },
		);
		assert.equal(result.kind, "unmeasured");
		assert.equal(result.state.phase.kind, "idle");
		assert.deepEqual(result.state.last, prior.last);
	}
});

test("missing output or duration is unmeasured", () => {
	for (const ended of [
		{ type: "response_ended" as const, at: 500, output: 0, durationMs: 100 },
		{ type: "response_ended" as const, at: 500, output: 10, durationMs: 0 },
		{ type: "response_ended" as const, at: 500, output: Number.NaN, durationMs: 100 },
	]) {
		const result = transition({ phase: { kind: "requested", requestStartedAt: 400 } }, ended);
		assert.equal(result.kind, "unmeasured");
	}
});

test("a response with no measurable decode window omits decode speed", () => {
	const { state } = run([
		{ type: "request_started", at: 100 },
		{ type: "delta", at: 300 },
		{ type: "response_ended", at: 300, output: 50, durationMs: 200 },
	]);
	assert.equal(state.last?.ttftMs, 200);
	assert.equal(state.last?.decodeMs, undefined);
	assert.equal(state.last?.decodeTps, undefined);
	assert.equal(state.last?.totalTps, 250);
});

test("response_ended without lifecycle events still measures total speed", () => {
	const result = transition(initialState(), {
		type: "response_ended",
		at: 500,
		output: 100,
		durationMs: 250,
	});
	assert.equal(result.kind, "measured");
	assert.equal(result.state.last?.totalTps, 400);
	assert.equal(result.state.last?.ttftMs, undefined);
	assert.equal(result.state.last?.decodeTps, undefined);
});

test("negative elapsed time is rejected instead of shown", () => {
	const { state } = run([
		{ type: "request_started", at: 200 },
		{ type: "response_started", at: 100 },
		{ type: "delta", at: 150 },
		{ type: "response_ended", at: 400, output: 100, durationMs: 200 },
	]);
	assert.equal(state.last?.ttftMs, undefined);
	assert.equal(state.last?.decodeMs, undefined);
	assert.equal(state.last?.totalTps, 500);
});

test("aggregateSpeeds uses a weighted average and skips invalid or failed samples", () => {
	const stats = aggregateSpeeds([
		{ output: 100, durationMs: 1000 },
		{ output: 300, durationMs: 1000 },
		{ output: 0, durationMs: 1000 },
		{ output: 100, durationMs: 0 },
		{ output: 100, durationMs: 1000, stopReason: "error" },
		{ output: 100, durationMs: 1000, stopReason: "aborted" },
		{ output: 100, durationMs: 1000, stopReason: "deferred" },
		{ output: 100, durationMs: 1000, stopReason: "pending" },
	]);
	assert.deepEqual(stats, { responses: 2, output: 400, durationMs: 2000, totalTps: 200, meanTps: 200 });
	assert.equal(aggregateSpeeds([]), undefined);
});

test("aggregateSpeeds separates weighted throughput from mean per-response rate", () => {
	const stats = aggregateSpeeds([
		{ output: 100, durationMs: 1000 },
		{ output: 900, durationMs: 3000 },
	]);
	assert.equal(stats?.totalTps, 250);
	assert.equal(stats?.meanTps, 200);
});

test("non-finite timestamps are ignored", () => {
	const { state } = run([
		{ type: "request_started", at: Number.NaN },
		{ type: "response_started", at: 100 },
		{ type: "delta", at: Number.POSITIVE_INFINITY },
		{ type: "response_ended", at: 500, output: 100, durationMs: 200 },
	]);
	assert.equal(state.phase.kind, "idle");
	assert.equal(state.last?.totalTps, 500);
	assert.equal(state.last?.ttftMs, undefined);
	assert.equal(state.last?.decodeMs, undefined);
});

test("response_ended from headers records ttft from headers and omits decode", () => {
	const { state } = run([
		{ type: "request_started", at: 100 },
		{ type: "response_started", at: 150 },
		{ type: "response_ended", at: 500, output: 100, durationMs: 200 },
	]);
	assert.equal(state.last?.ttftMs, 50);
	assert.equal(state.last?.decodeMs, undefined);
	assert.equal(state.last?.decodeTps, undefined);
});

test("response_ended from requested omits ttft and decode", () => {
	const { state } = run([
		{ type: "request_started", at: 100 },
		{ type: "response_ended", at: 500, output: 100, durationMs: 200 },
	]);
	assert.equal(state.last?.ttftMs, undefined);
	assert.equal(state.last?.decodeMs, undefined);
	assert.equal(state.last?.decodeTps, undefined);
});

test("a negative decode window is rejected", () => {
	const { state } = run([
		{ type: "request_started", at: 0 },
		{ type: "response_started", at: 10 },
		{ type: "delta", at: 100 },
		{ type: "response_ended", at: 50, output: 100, durationMs: 200 },
	]);
	assert.equal(state.last?.ttftMs, 100);
	assert.equal(state.last?.decodeMs, undefined);
	assert.equal(state.last?.decodeTps, undefined);
});

test("rates that overflow to Infinity are omitted or rejected", () => {
	const ended = transition(
		{ phase: { kind: "requested", requestStartedAt: 0 } },
		{ type: "response_ended", at: 500, output: 1, durationMs: Number.MIN_VALUE },
	);
	assert.equal(ended.kind, "unmeasured");

	const { state } = run([
		{ type: "request_started", at: 0 },
		{ type: "delta", at: 0 },
		{ type: "response_ended", at: Number.MIN_VALUE, output: 1, durationMs: 1000 },
	]);
	assert.equal(state.last?.totalTps, 1);
	assert.equal(state.last?.decodeTps, undefined);

	const stats = aggregateSpeeds([
		{ output: 1, durationMs: Number.MIN_VALUE },
		{ output: 100, durationMs: 1000 },
	]);
	assert.deepEqual(stats, { responses: 1, output: 100, durationMs: 1000, totalTps: 100, meanTps: 100 });
});
