// The plugin's texts people see: the TPS figure's names, its popover's labels and its rows.

import { tpsPlugin } from "./plugin.ts";

/** The TPS plugin's texts, by key. */
export const messages = tpsPlugin.messages({
	en: {
		tpsName: "Tokens/s",
		tpsUnit: "tok/s",
		ariaActive: (value: string) => `${value} tokens/s, streaming`,
		ariaLast: (value: string) => `${value} tokens/s, last response`,
		ariaEmpty: "Tokens/s, no response yet",
		streamingNow: "Streaming now",
		lastResponse: "Last response",
		recentAverage: "Recent average",
		noResponse: "No completed response in this conversation yet.",
		outputTokens: "Output tokens",
		duration: "Duration",
		ttft: "Time to first token",
		decode: "Decode",
		responses: "Responses",
		tokens: (count: number) => `~${count} tokens`,
	},
});
