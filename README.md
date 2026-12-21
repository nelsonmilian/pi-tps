# TPS — live tokens/s for Pi Roam

A Pi Roam plugin (`nmilian.tps`) that puts a live tokens-per-second figure in the composer footer, beside the model
picker and the context, cache and cost figures. It is a port of the Pi CLI `tps` extension.

| Streaming | Idle |
| --- | --- |
| ![Active rate while an answer streams](docs/footer-active.png) | ![Last response's rate when idle](docs/footer-idle.png) |

## What it shows

- **While an answer streams** — the active rate, in accent colour, with a 12-segment bar (full at 1200 tok/s) and the
  number. The rate is estimated from the streaming partial as its output tokens grow, over a rolling 2-second window,
  and decays if the stream stalls.
- **When idle** — the last response's end-to-end rate (`usage.output / durationMs`).
- **On press** — a popover with:
  - **Streaming now**: the current rate and estimated output tokens
  - **Last response**: rate, output tokens, duration, time to first token and decode speed
  - **Recent average**: the weighted rate across the responses the conversation holds

The figure is a `footer` composer part (`composerPart`), so it appears in every session composer and follows the
conversation it belongs to — the main conversation or a subagent's. A narrow composer keeps the number and drops the
bar.

## Install

Requires Pi Roam 1.10 or later.

```sh
pi-roam plugin install git:github.com/nelsonmilian/pi-tps --yes
```

Or from a clone:

```sh
git clone https://github.com/nelsonmilian/pi-tps
pi-roam plugin install ./pi-tps --yes
```

Then reload the page. The plugin is on by default; `pi-roam plugin off nmilian.tps` turns it off.

## How it measures

- **Streaming** — `live.ts` counts the characters of the partial message's text and thinking blocks and divides by
  pi-ai's 3.5 characters per token, or uses the provider's reported `usage.output` when that is larger (a streaming
  partial can report a placeholder count of 1). Samples go into a 2-second rolling window; the component re-renders
  every 500 ms while active.
- **Committed responses** — each assistant message's `usage.output` over its `durationMs` gives the idle rate. Time to
  first token and decode speed come from the first and last partial seen for that response.
- **State machine** — `state.ts` and `test/state.test.ts` are the Pi CLI `tps` extension's pure timing machine and
  tests, kept as they were. `live.ts` adds the browser-side estimate, the rolling rate, the bar and the response
  samples read from committed entries.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

`npm run check` runs `tsc`, Biome and `pi-roam plugin check`. The tests run under Node 26 with Pi Roam's test
registrar (`getTestContext`).

Until `@earendil-works/pi-roam` is published to npm, `npm install` cannot fetch it. Install the other dev
dependencies and link the running Pi's copy into `node_modules` — `@earendil-works/pi-roam`, plus the host packages it
provides (`react`, `react-dom`, `@types/react`, `@types/react-dom`, `@earendil-works/elanor-*`) — so `tsc`, Biome and
the tests run.

## License

MIT — see [LICENSE](LICENSE).
