# TPS

Live tokens/s for Pi Roam's conversations, in the composer footer beside the model picker and the context, cache and
cost figures.

- While an answer streams: the active rate (a 12-segment bar, full at 1200 tok/s, and the number), estimated from the
  streaming partial as its output tokens grow.
- When idle: the last response's end-to-end rate (`usage.output / durationMs`).
- A press opens a popover: the last response's output tokens, duration, time to first token, decode speed, and the
  conversation's recent weighted average (from the assistant messages the page holds).

The figure is a `footer` composer part (`composerPart`), so it works in every session composer and follows the
conversation it shows (the main one or a subagent's). A narrow composer keeps the number and drops the bar.

## Ported from the Pi CLI extension

`state.ts` and `state.test.ts` are the Pi CLI `tps` extension's pure timing machine and tests (`~/.pi/agent/extensions/tps`).
`live.ts` adds the page's live estimate (pi-ai's 3.5 characters per token), the rolling rate, the speed bar and the
response samples read from committed entries.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

Until `@earendil-works/pi-roam` is published to npm, install the other dev dependencies and link the running Pi's
package into `node_modules/@earendil-works/pi-roam` (and its `react`, `react-dom`, `@types/react`, `@types/react-dom`
and `@earendil-works/elanor-*` host packages) so `tsc`, `biome` and the tests run; the tests need Node 26
(`getTestContext`). In this machine the plugin is installed from `~/Projects/pi-tps` and applies with the control
plugin's `apply`.
