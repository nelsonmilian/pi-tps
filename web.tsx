// The live tokens/s figure in the composer footer (its `footer` slot): the streaming rate while an answer arrives, the
// last response's end-to-end rate when idle, and a popover with the last response's output, duration, TTFT and decode
// speed plus the conversation's recent weighted average. A `footer` composer part sits in the footer row with the model
// picker, location and built-in figures (context, cache, cost); its root is ordered after them (`tps.module.css`).

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	type AssistantMessage,
	type ConversationView,
	type EntryRecord,
	type LiveState,
	Popover,
	useHeld,
	useMessages,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { appendSample, barSegments, type LiveSample, liveRate, liveTokens, responsesOf } from "./live.ts";
import { messages } from "./messages.ts";
import { tpsPlugin } from "./plugin.ts";
import { aggregateSpeeds, BAR_MAX_TPS, type ResponseMetrics, SEGMENTS } from "./state.ts";
import styles from "./tps.module.css";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	composerPart(self, { slot: "footer", part: tpsPlugin.id("live"), component: TpsFigure });
});

const NO_ENTRIES: readonly EntryRecord[] = [];
const SEGMENT_INDEX = Array.from({ length: SEGMENTS }, (_, index) => index);

/** A finished streaming response: when its first partial was seen (TTFT) and how long the stream then took. */
type Finished = { readonly key: number; readonly ttftMs: number | undefined; readonly decodeMs: number | undefined };

/** The streaming samples of the current partial answer. */
type Tracker = {
	readonly key: number;
	samples: LiveSample[];
	readonly firstAt: number;
	tokens: number;
	finished?: { readonly ttftMs: number | undefined; readonly decodeMs: number | undefined };
};

/** The live state of the partial answer `partial` (Durable's `pi.live.generation.message`). */
function useLive(partial: AssistantMessage | undefined): {
	readonly active: boolean;
	readonly rate: number | undefined;
	readonly tokens: number | undefined;
	readonly finished: Finished | undefined;
} {
	const tracker = useRef<Tracker | undefined>(undefined);
	const [, force] = useState(0);
	const rerender = useCallback(() => force((count) => count + 1), []);
	useEffect(() => {
		const current = tracker.current;
		if (partial === undefined) {
			if (current !== undefined && current.finished === undefined) {
				current.finished = {
					ttftMs: elapsed(current.key, current.firstAt),
					decodeMs: elapsed(current.firstAt, Date.now()),
				};
				rerender();
			}
			return;
		}
		const now = Date.now();
		const tokens = liveTokens(partial);
		if (current === undefined || current.key !== partial.timestamp) {
			tracker.current = { key: partial.timestamp, samples: [{ at: now, tokens }], firstAt: now, tokens };
			rerender();
			return;
		}
		current.tokens = tokens;
		const previous = current.samples[current.samples.length - 1];
		if (previous === undefined || tokens !== previous.tokens || now - previous.at >= 250) {
			current.samples = appendSample(current.samples, { at: now, tokens });
			rerender();
		}
	}, [partial, rerender]);
	const current = tracker.current;
	const active = partial !== undefined && current !== undefined && current.key === partial.timestamp;
	// A stalled stream's rate falls while the partial stays: re-render a couple of times a second while active.
	useEffect(() => {
		if (!active) return;
		const id = setInterval(rerender, 500);
		return () => clearInterval(id);
	}, [active, rerender]);
	const rate = active && current !== undefined ? liveRate(current.samples, 2000, Date.now()) : undefined;
	const finished = current?.finished === undefined ? undefined : { key: current.key, ...current.finished };
	return { active, rate, tokens: active ? current?.tokens : undefined, finished };
}

/** A finite elapsed time from `start` to `end`, or `undefined` when negative or not finite. */
function elapsed(start: number, end: number): number | undefined {
	const delta = end - start;
	return Number.isFinite(delta) && delta >= 0 ? delta : undefined;
}

/** A rate rounded for people, or an em dash without one. */
function fmtRate(value: number | undefined): string {
	return value === undefined || !Number.isFinite(value) ? "—" : String(Math.round(value));
}

/** A duration in seconds with two decimals. */
function fmtSeconds(ms: number): string {
	return `${(ms / 1000).toFixed(2)}s`;
}

/** The composer footer's live tokens/s figure. */
function TpsFigure({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const session = where.session;
	const conversation = where.conversation;
	const hold = useHeld(
		AgentConversation,
		session === undefined || conversation === undefined ? undefined : { session, conversation },
		["view"],
	);
	const view = hold.kind === "ready" ? (hold.held.data.view as ConversationView | null | undefined) : undefined;
	const live = view?.docs["pi.live"] as LiveState | undefined;
	const partial = live?.generation?.message as unknown as AssistantMessage | undefined;
	const entries = view?.entries ?? NO_ENTRIES;
	const responses = useMemo(() => responsesOf(entries), [entries]);
	const average = useMemo(() => aggregateSpeeds(responses), [responses]);
	const { active, rate, tokens, finished } = useLive(partial);
	if (session === undefined || conversation === undefined || view === undefined || view === null) return null;

	const last = responses[responses.length - 1];
	const lastTotal = last === undefined ? undefined : last.output / (last.durationMs / 1000);
	const shown = active ? rate : lastTotal;
	const state = active ? "active" : shown !== undefined ? "last" : "empty";
	const rounded = shown === undefined ? undefined : Math.round(shown);
	const filled = barSegments(shown ?? 0, SEGMENTS, BAR_MAX_TPS);
	const label = rounded === undefined ? (active ? "…" : "—") : String(rounded);
	const aria = state === "active" ? t("ariaActive", label) : state === "last" ? t("ariaLast", label) : t("ariaEmpty");
	const watched =
		finished !== undefined && last !== undefined && finished.key === last.timestamp ? finished : undefined;
	const lastMetrics: ResponseMetrics | undefined =
		last === undefined || lastTotal === undefined
			? undefined
			: {
					output: last.output,
					durationMs: last.durationMs,
					totalTps: lastTotal,
					...(watched?.ttftMs !== undefined ? { ttftMs: watched.ttftMs } : {}),
					...(watched?.decodeMs !== undefined ? { decodeMs: watched.decodeMs } : {}),
					...(watched?.decodeMs !== undefined && watched.decodeMs > 0
						? { decodeTps: last.output / (watched.decodeMs / 1000) }
						: {}),
				};

	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger aria-label={aria} className={styles.figure} data-tps="" data-tps-state={state}>
				<span aria-hidden className={styles.bar} data-tps-bar="">
					{SEGMENT_INDEX.map((index) => (
						<span className={index < filled ? styles.on : styles.off} key={index} />
					))}
				</span>
				<span className={styles.value} data-tps-value="">
					{label}
				</span>
				<span className={styles.unit}>{t("tpsUnit")}</span>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" side="top" sideOffset={4}>
					<Popover.Popup className={styles.popup} data-tps-detail="">
						<Popover.Title>{t("tpsName")}</Popover.Title>
						{active ? (
							<Section headline={`${fmtRate(rate)} ${t("tpsUnit")}`} title={t("streamingNow")}>
								<Row label={t("outputTokens")} value={t("tokens", tokens ?? 0)} />
							</Section>
						) : lastMetrics !== undefined ? (
							<Section headline={`${fmtRate(lastMetrics.totalTps)} ${t("tpsUnit")}`} title={t("lastResponse")}>
								<Row label={t("outputTokens")} value={String(Math.round(lastMetrics.output))} />
								<Row label={t("duration")} value={fmtSeconds(lastMetrics.durationMs)} />
								{lastMetrics.ttftMs !== undefined ? (
									<Row label={t("ttft")} value={fmtSeconds(lastMetrics.ttftMs)} />
								) : null}
								{lastMetrics.decodeTps !== undefined ? (
									<Row label={t("decode")} value={`${fmtRate(lastMetrics.decodeTps)} ${t("tpsUnit")}`} />
								) : null}
							</Section>
						) : (
							<p className={styles.note}>{t("noResponse")}</p>
						)}
						{average !== undefined ? (
							<Section headline={`${fmtRate(average.totalTps)} ${t("tpsUnit")}`} title={t("recentAverage")}>
								<Row label={t("responses")} value={String(average.responses)} />
								<Row label={t("outputTokens")} value={String(Math.round(average.output))} />
								<Row label={t("duration")} value={fmtSeconds(average.durationMs)} />
							</Section>
						) : null}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** A block of the popover: its heading, its headline figure and its rows. */
function Section({
	title,
	headline,
	children,
}: {
	readonly title: string;
	readonly headline: string;
	readonly children: ReactNode;
}) {
	return (
		<section className={styles.section}>
			<header className={styles.head}>
				<span>{title}</span>
				<span className={styles.headline}>{headline}</span>
			</header>
			<dl className={styles.rows}>{children}</dl>
		</section>
	);
}

/** One labelled value of a section. */
function Row({ label, value }: { readonly label: string; readonly value: string }) {
	return (
		<div className={styles.row}>
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>
	);
}
