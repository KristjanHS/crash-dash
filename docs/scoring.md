# How the score works

Five steps turn raw daily data into one alert band and decide whether to ping you. The data flow as one
diagram is in [architecture.md](architecture.md). The indicators are in [indicators.md](indicators.md),
and the reasons behind their cut-lines in [indicator-cut-provenance.md](indicator-cut-provenance.md).

## 1. Each indicator becomes a traffic light

Every indicator scores GREEN / AMBER / RED off its level and/or its 20-day velocity.

## 2. Confirmation (worse at once, better after 2 closes)

A worse state counts on the same close. An improvement counts only once it has held for 2 consecutive
clean closes (`CONFIRM_TIERS` in `src/family-table.ts`, 2 for every family; the fold is
`asymConfirmedStateSeries` in `src/domain-fold.ts`). Escalation gets no buffer because the
free/keyless feeds this project is limited to already arrive late, and a buffer would stack a
self-inflicted delay on top of an unavoidable one; the stand-down buffer is where whipsaw is bought
back. So during a stand-down the raw state can read calmer than the confirmed state for a close.

Positions work differently. The leg-level regime fold in `src/danger-engine.ts` keeps its own
symmetric 2-close confirmation on top of a re-risk deadband.

## 3. Confirmed states feed a family panel

Related indicators group into danger families (credit, rates, volatility, valuation, …, `src/families.ts`);
a family fires when its members' confirmed states cross its rule.

## 4. The dial turns family breadth into a regime, and the regime into the alert band

The T1 dial (`src/t1dial.ts`) reads how many leading + coincident families are firing and lands on a
target rung 1–9 on the ladder (1 = Semis, most aggressive; 9 = Staples, most defensive). That rung becomes
a `dangerScore = (rung − 1) / 8`, and cuts at rung 3 / 5 / 7 (`NOTIFY_REGIME_CUTS`) name the regime
(Calm / Caution / Stress / Crisis), which sets the base band:

| Band | Regime | Roughly means | ntfy priority |
|---|---|---|---|
| OK | Calm | Nothing elevated. | none (never pushes) |
| WATCH | Caution | Stress building, worth a glance. | 2 (near-silent) |
| WARNING | Stress | Elevated crash probability vs normal. | 4 |
| CRITICAL | Crisis | Multiple stress signals aligned. | 5 (bypasses Do-Not-Disturb) |

The whole chain is built to rise fast and fall slow (`src/alert-band.ts`):

`band = max(deEscalationLag(dialBand, N=2 days), escalatorFloor)`, then `+1` if credit diverges, then a
stale-feed hold. The binding step is named on the alert row as `bandReason` (`floor:geo`, `lag-hold`,
`regime`, `divergence`, `verdict-hold`).

- De-escalation lag: a *higher* read applies instantly; a *lower* one only after it holds 2 calendar
  days (`DE_ESCALATION_DAYS`).
- Six hard escalator floors (`FLOOR_SOURCES`) bypass that lag entirely. Each has a cap, the highest band
  its own expression can ever reach, and the first at the max wins the `bandReason`:

| Floor | Fires when | Cap |
|---|---|---|
| `credit` | F1 or F2 confirmed RED. Two keys (a coincident family also firing) ⇒ CRITICAL; one key ⇒ WARNING | CRITICAL |
| `r4` | the R4 cash breaker reached phase `cash`. Phases are `equity → cash → re-entry`, entered on the first qualifying close, with no arming delay | CRITICAL |
| `geo` | manual flags + one per distinct auto GEO factor (G1/BRENT/OVX all read oil ⇒ one flag between them) + declared crisis stage: ≥ 1 ⇒ WATCH, ≥ 2 ⇒ WARNING | WARNING |
| `rate` | RATE-channel non-confirmer score ≥ 2 | WATCH |
| `ew` | any EARLY-WARN downside break AMBER-or-worse. Advisory: *monitor, do not de-risk* | WATCH |
| `coverage` | a family's verdict is degraded by missing inputs while at least one daily feed is fresh: "we cannot see", never "the market moved" (`coverageArmed`) | WATCH |

- Divergence bump (+1): one notch up when HY OAS is widening over 30 days *into* a QQQ near-252d
  high. It can't manufacture a crisis from calm: from OK it reaches only WATCH.
- Stale-feed hold: while any indicator is stale for its cadence, the band cannot step *down* below the
  previous run's. A stale-benign feed is never trusted to have improved things.

The floors move the alert LEVEL only. They never pick which leg you hold. The level and the position
are two different machines, each with its own list of inputs:

- What raises the ALERT LEVEL: the dial's own regime (the base band above; the rest only `max` over it),
  the six floors above, the de-escalation lag, the +1 divergence bump and the stale-feed hold. Whichever
  binds names itself as the `bandReason`. A floor *mechanism* raises the alert only, but the reading behind
  it may still move the position by another route (the `cr`/`rt` families carry `MEMBER_WEIGHT` rows; only
  the early-warn nudge `ew` is cleanly notify-only).
- What moves the POSITION (which leg you hold): the dial's rung window `[lo,hi]`. This is where
  valuation enters, through `ECY` (excess CAPE yield, trend-gated), the valuation family's one weighted
  member. CAPE itself (F7) is an unscored context card that only feeds `ECY`, and `computeT1Dial`
  carries no valuation multiplier. Valuation is a no-arm family (`NO_ARM_FAMILIES`), so `ECY` never arms
  or widens the window; its `MEMBER_WEIGHT.ECY` row deepens the rung within the window through `legP`,
  and it scores each leg through the `vb` cell (`FAMILY_LEG_WEIGHT.vb`). Then the per-leg danger field inside that window (the family cells and their
  `MEMBER_WEIGHT` rows); the exogenous danger term (a confirmed oil shock, read from G1, OVX and
  Brent; each leg's danger is the `max` of this term and its other terms, never their sum, and
  `GP_CAP_FRACTION` caps the oil term just below the amber cut); the re-risk deadband (`RERISK_DEADBAND`, which makes re-risking *slower*, never
  faster; a re-risk commits on one close like a de-risk, subject only to this deadband and the trend
  veto); `TREND_GATE_FLOOR`; `CONC_THRESHOLD`; the cash overlay (scales non-equity without changing the
  leg); the R4 cash breaker (takes you off the ladder entirely).

`r4` and `geo` are the entries on both lists, for different reasons. For `r4` the causation runs the
other way: the breaker moves the position, and *that* is why its floor fires. For `geo` a single reading
has two separate effects: the same confirmed oil shock feeds the geo escalator floor *and*
`legDangerShare`'s exogenous term in `src/danger-share.ts` (band = how loud, position = what to hold;
the double-count is deliberate). Leg selection is `computeField(…, dial.band, …)` in `src/run-core.ts`,
which reads the dial's rung window, never the composed alert band.

## 5. When it pings you

The run is daily, but it stays quiet unless one of four independent triggers fires:

- Notify on upgrade only: a push fires when the band *rises* vs. the previous run. Same-level runs and
  downgrades are silent (but still logged).
- Held-sleeve change: a change of the held ladder leg pushes on its own, in *either* direction (even a
  lateral EM → Value with the band unchanged); the title then reads `hold changed EM -> Value`.
- Weekly re-assert: a still-elevated alert (≥ WARNING) re-pings after 7 days even with no change, so a
  stuck warning doesn't fade from mind. A push that *failed* to deliver re-fires on the next run
  regardless of the interval.
- Late fault: a notify-worthy fault that the previous run logged after its own push triggers one on this
  run, to the phone only.

Stale data does not push by itself. If the latest data is lagging past the daily cut, the next push flags it
(`[!] feed lag`), and each individually lagging indicator is named (`[!] lagging legs: …`) against its
own resolved cut: a per-feed `lagAfterDays` where the registry declares one, else the cadence tier
(`LAG_THRESHOLDS` in `src/ladder.ts` is the one source for both; the tiers track the publishers'
calendars, so don't restate their values here). An optional dead-man ping (an operator-side schedule,
[running.md](running.md#scheduled-jobs)) catches the opposite failure: a run that stops
firing entirely.
