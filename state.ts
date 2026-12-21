/**
 * Pure response-timing state machine for the tps extension.
 *
 * The extension feeds provider lifecycle events into `transition()`.
 * `transition()` is deterministic and uses the event timestamps, so it can be
 * tested without Pi or a live model.
 */

export const BAR_MAX_TPS = 1200;
export const SEGMENTS = 12;

export type StopReason = "pending" | "stop" | "length" | "toolUse" | "error" | "aborted" | "deferred";

export type Phase =
	| { kind: "idle" }
	| { kind: "requested"; requestStartedAt: number }
	| { kind: "headers"; requestStartedAt: number; responseAt: number }
	| { kind: "streaming"; requestStartedAt: number; responseAt?: number; firstDeltaAt: number };

export type SpeedEvent =
	| { type: "request_started"; at: number }
	| { type: "response_started"; at: number }
	| { type: "delta"; at: number }
	| { type: "response_ended"; at: number; output: number; durationMs: number; stopReason?: StopReason };

export interface ResponseMetrics {
	output: number;
	durationMs: number;
	totalTps: number;
	ttftMs?: number;
	decodeMs?: number;
	decodeTps?: number;
}

export interface MachineState {
	phase: Phase;
	last?: ResponseMetrics;
}

export type TransitionResult =
	| { kind: "measured"; state: MachineState; metrics: ResponseMetrics }
	| { kind: "unmeasured"; state: MachineState }
	| { kind: "updated"; state: MachineState };

export interface SpeedSample {
	output: number;
	durationMs: number;
	stopReason?: StopReason;
}

export interface SessionSpeed {
	responses: number;
	output: number;
	durationMs: number;
	/** Weighted session throughput: total output divided by total response time. */
	totalTps: number;
	/** Unweighted mean of each response's end-to-end tokens/s. */
	meanTps: number;
}

export function initialState(): MachineState {
	return { phase: { kind: "idle" } };
}

function elapsedMs(start: number, end: number): number | undefined {
	const delta = end - start;
	return Number.isFinite(delta) && delta >= 0 ? delta : undefined;
}

function validCount(value: number): boolean {
	return Number.isFinite(value) && value > 0;
}

export function isUnmeasuredStopReason(stopReason: StopReason | undefined): boolean {
	return stopReason === "error" || stopReason === "aborted" || stopReason === "deferred" || stopReason === "pending";
}

export function isMeasurableSample(sample: SpeedSample): boolean {
	if (isUnmeasuredStopReason(sample.stopReason)) return false;
	if (!validCount(sample.output) || !validCount(sample.durationMs)) return false;
	return Number.isFinite(sample.output / (sample.durationMs / 1000));
}

export function transition(state: MachineState, event: SpeedEvent): TransitionResult {
	switch (event.type) {
		case "request_started":
			if (!Number.isFinite(event.at)) return { kind: "updated", state };
			if (state.phase.kind === "headers" || state.phase.kind === "streaming") {
				return { kind: "updated", state };
			}
			return {
				kind: "updated",
				state: { ...state, phase: { kind: "requested", requestStartedAt: event.at } },
			};

		case "response_started": {
			if (!Number.isFinite(event.at)) return { kind: "updated", state };
			if (state.phase.kind !== "requested") return { kind: "updated", state };
			if (event.at < state.phase.requestStartedAt) return { kind: "updated", state };
			return {
				kind: "updated",
				state: {
					...state,
					phase: {
						kind: "headers",
						requestStartedAt: state.phase.requestStartedAt,
						responseAt: event.at,
					},
				},
			};
		}

		case "delta": {
			if (!Number.isFinite(event.at)) return { kind: "updated", state };
			if (state.phase.kind === "idle") return { kind: "updated", state };
			if (state.phase.kind === "streaming") return { kind: "updated", state };
			if (event.at < state.phase.requestStartedAt) return { kind: "updated", state };
			if (state.phase.kind === "headers") {
				if (event.at < state.phase.responseAt) return { kind: "updated", state };
				return {
					kind: "updated",
					state: {
						...state,
						phase: {
							kind: "streaming",
							requestStartedAt: state.phase.requestStartedAt,
							responseAt: state.phase.responseAt,
							firstDeltaAt: event.at,
						},
					},
				};
			}
			return {
				kind: "updated",
				state: {
					...state,
					phase: {
						kind: "streaming",
						requestStartedAt: state.phase.requestStartedAt,
						firstDeltaAt: event.at,
					},
				},
			};
		}

		case "response_ended": {
			const idle: MachineState = { ...state, phase: { kind: "idle" } };
			if (isUnmeasuredStopReason(event.stopReason)) {
				return { kind: "unmeasured", state: idle };
			}
			if (!validCount(event.output) || !validCount(event.durationMs)) {
				return { kind: "unmeasured", state: idle };
			}
			const totalTps = event.output / (event.durationMs / 1000);
			if (!Number.isFinite(totalTps)) {
				return { kind: "unmeasured", state: idle };
			}

			let ttftMs: number | undefined;
			let decodeMs: number | undefined;
			if (state.phase.kind === "streaming") {
				ttftMs = elapsedMs(state.phase.requestStartedAt, state.phase.firstDeltaAt);
				const rawDecode = elapsedMs(state.phase.firstDeltaAt, event.at);
				if (rawDecode !== undefined && rawDecode > 0) decodeMs = rawDecode;
			} else if (state.phase.kind === "headers") {
				ttftMs = elapsedMs(state.phase.requestStartedAt, state.phase.responseAt);
			}

			const decodeTps = decodeMs !== undefined ? event.output / (decodeMs / 1000) : undefined;
			const metrics: ResponseMetrics = {
				output: event.output,
				durationMs: event.durationMs,
				totalTps,
				...(ttftMs !== undefined ? { ttftMs } : {}),
				...(decodeMs !== undefined ? { decodeMs } : {}),
				...(decodeTps !== undefined && Number.isFinite(decodeTps) ? { decodeTps } : {}),
			};
			return { kind: "measured", state: { phase: { kind: "idle" }, last: metrics }, metrics };
		}
	}
}

export function aggregateSpeeds(samples: readonly SpeedSample[]): SessionSpeed | undefined {
	let responses = 0;
	let output = 0;
	let durationMs = 0;
	let rateSum = 0;
	for (const sample of samples) {
		if (!isMeasurableSample(sample)) continue;
		responses += 1;
		output += sample.output;
		durationMs += sample.durationMs;
		rateSum += sample.output / (sample.durationMs / 1000);
	}
	if (responses === 0) return undefined;
	const totalTps = output / (durationMs / 1000);
	if (!Number.isFinite(totalTps)) return undefined;
	return {
		responses,
		output,
		durationMs,
		totalTps,
		meanTps: rateSum / responses,
	};
}
