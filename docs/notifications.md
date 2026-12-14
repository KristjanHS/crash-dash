# Decoding a notification

A push usually means something changed: the alert band rose or the held rung moved.
[When it pings you](scoring.md#5-when-it-pings-you) lists every trigger. Here is one, printed by `npm run sim:notify -- dial-watch`, with what each part means:

```
crash-dash - OK -> WATCH                          ← title: the band change that fired the push
OK -> WATCH                                       ← same transition, in the body
Dial: Caution (rung 4/9)                          ← the T1 dial regime + its rung on the 9-leg ladder
Guidance: risk is elevating one notch - monitor; no action required yet.

HY OAS: 3.04% (AMBER) · 30d Δ +0.29%              ← one line per NON-GREEN indicator: what moved
── anchors ──                                     ← gauges that print even when calm,
10y−3m: 0.30% (GREEN) · 20d Δ +0.00%                 so every push carries a level sense
VIX: 15.00 (GREEN) · 20d Δ +0.00
73 others GREEN                                   ← everything else: counted, not listed
Dial Caution r4 · families 1/7 firing (credit) → WATCH   ← dial + family breadth → band
  credit AMBER, 0 red / 1 elevated of 9           ← one line per firing family: how many members
as of 2026-07-13                                  ← date of the latest data

Not investment advice. Informational only; data may be delayed or wrong.
```

The push is a heads-up. Only the indicators carrying news print; the full per-indicator list
lives on the dashboard (`/lab`, the read API) and in the local `npm start` console transcript.

Read one indicator line left to right:

| Piece | Example | Meaning |
|---|---|---|
| Name | `HY OAS` | Which indicator, by its short name ([indicators.md](indicators.md)). |
| Level | `3.04%` | Today's value. Here, a 3.04% credit spread. |
| State | `(AMBER)` | This indicator's traffic-light: GREEN = calm, AMBER = building stress, RED = high stress. |
| Change | `30d Δ +0.29%` | How much the value moved over the span shown: 20 trading days for most daily indicators, 30 for HY OAS. |

The state shown is the confirmed one, which drives the alert. A worse state confirms same-day, but an
improvement waits 2 clean closes, so during a stand-down the raw state can already be calmer than the
state shown. The line carries no separate "raw" annotation ([scoring.md](scoring.md)).

The header and the summary lines tie it together.

- `OK -> WATCH`: the alert band changed; that upward step is why this push fired. (A re-assert of a
  stuck alert instead reads `still WARNING`.)
- The indicator block: every indicator that isn't GREEN, so you see at a glance what moved, then the
  three anchors (`HY OAS` · `10y−3m` · `VIX`) even when they're calm, then a count of the rest.
- `Dial Caution r4 · families 1/7 firing (credit)`: the T1 dial regime
  (Calm / Caution / Stress / Crisis) and its target rung on the 9-leg ladder, plus how many of the
  danger families are firing (and which ones).
- `→ WATCH`: the alert band the dial maps to, after the de-escalation lag and any hard escalator
  floors ([scoring.md](scoring.md)).

So this message says: *high-yield credit is AMBER, the credit family is firing, and the dial moved to
Caution, enough to trip WATCH. Look closer.*

New to a term like *credit spread*, *OAS*, or *20d Δ*? The [glossary](glossary.md) explains each in plain
English.
