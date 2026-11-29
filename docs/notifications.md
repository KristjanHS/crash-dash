# Decoding a notification

You only get pinged when things get worse ([When it pings you](scoring.md#5-when-it-pings-you)), so a
real message is an alert. Here is one, with what each part means:

```
crash-dash - OK -> WATCH                          ← title: the band change that fired the push
OK -> WATCH                                       ← same transition, in the body
Dial: Caution (rung 4/9)                          ← the T1 dial regime + its rung on the 9-leg ladder
Guidance: risk is elevating one notch — monitor; no action required yet.

HY OAS: 6.12% (RED) · 30d Δ +1.80%                ← one line per NON-GREEN indicator: what moved
IG OAS: 1.62% (AMBER) · 20d Δ +0.45%
10y−3m: 0.42% (AMBER) · 20d Δ -0.15%
── anchors ──                                     ← three gauges that print even when calm,
VIX: 14.30 (GREEN) · 20d Δ +0.12                     so every push carries a level sense
46 others GREEN                                   ← everything else: counted, not listed
Dial Caution r4 · families 2/7 firing (credit, rates) → WATCH   ← dial + family breadth → band
as of 2026-06-23                                  ← date of the latest data
```

The push is a heads-up. Only the indicators carrying news print; the full per-indicator list
lives on the dashboard (`/lab`, the read API) and in the local `npm start` console transcript.

Read one indicator line left to right:

| Piece | Example | Meaning |
|---|---|---|
| Name | `HY OAS` | Which indicator, by its short name ([indicators.md](indicators.md)). |
| Level | `6.12%` | Today's value. Here, a 6.12% credit spread. |
| State | `(RED)` | This indicator's traffic-light: GREEN = calm, AMBER = building stress, RED = high stress. |
| 20d Δ | `+1.80%` | How much the value moved over the last 20 trading days (~1 month). Positive = stress rising. |

The state shown is the confirmed one, which drives the alert. A worse state confirms same-day, but an
improvement waits 2 clean closes, so during a stand-down the raw state can already be calmer than the
state shown. The line carries no separate "raw" annotation ([scoring.md](scoring.md)).

The header and the last two lines tie it together.

- `OK -> WATCH`: the alert band changed; that upward step is why this push fired. (A re-assert of a
  stuck alert instead reads `still WARNING`.)
- The indicator block: every indicator that isn't GREEN, so you see at a glance what moved, then the
  three anchors (`HY OAS` · `10y−3m` · `VIX`) even when they're calm, then a count of the rest.
- `Dial Caution r4 · families 2/7 firing (credit, rates)`: the T1 dial regime
  (Calm / Caution / Stress / Crisis) and its target rung on the 9-leg ladder, plus how many of the
  danger families are firing (and which ones).
- `→ WATCH`: the alert band the dial maps to, after the de-escalation lag and any hard escalator
  floors ([scoring.md](scoring.md)).

So this message says: *high-yield credit just went RED, the credit and rates families are firing, and the
dial moved to Caution, enough to trip WATCH. Look closer.*

New to a term like *credit spread*, *OAS*, or *20d Δ*? The [glossary](glossary.md) explains each in plain
English.
