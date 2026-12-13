# Indicators tracked

## How a raw number becomes a traffic light

The live signal set is `ALL_INDICATORS` (`src/registry.ts`). It splits across the scoring families in
`GLOBAL_FAMILIES` (`src/families.ts`), plus pension-drawdown legs and NVDA, which belongs to no family.
The counts move, so probe the symbols for them. Signals come from keyless public feeds (FRED, the US
Treasury, the Fed's EBP and forward-curve files, the ECB) and a daily-closes feed for anything
price-based. FRED's credit-spread and volatility-index ids are refused (`REFUSED_SERIES`), and daily
closes have no free source, so those indicators degrade.
A dead feed never blanks the board. The signal freezes at its last value and gets flagged stale.

A signal has up to six OR'd legs rather than one threshold (`src/domain-legs.ts`): the hand-set
absolute level, the 20-day velocity, measured EVT tail cuts, and regime-relative σ cuts. The worst
leg that fires wins, and RED is tested before AMBER. A measured leg can only make a signal fire
*earlier*. Without one, convention behaviour stays byte-identical.

The signals with a measured leg are exactly the keys of `CALIB_MAP` (`src/domain-cuts.ts`). Probe that
symbol for the set and its size; a list printed here would rot. Everything else is a hand-set
convention. A mapped entry means *some* leg is measured, which does not make the level cut measured.
The reason behind each cut is in [indicator-cut-provenance.md](indicator-cut-provenance.md).
Many signals skip `classify()` altogether and run bespoke scorers with their own
constants (`scorers-price.ts` / `scorers-composite.ts`); count them off the registry.

A worse state confirms on the same close; an improvement stands down only after 2 clean closes
(`CONFIRM_TIERS` in `src/family-table.ts`, 2 for every family). The per-family table stays so that
re-buffering one family's stand-down is a one-value edit.

Staleness is a flag, and it never vetoes a reading. A stale reading still scores at its frozen last
value; only the band-level verdict-hold reacts to it. `lagCutFor()` resolves a per-indicator
`lagAfterDays` first, else the cadence tier.

Roll-up is worst-member-wins, with no averaging and no quorum. One RED member turns its whole family
RED, and the dial reads families.

## The founding fast-track subset

The live registry (`ALL_INDICATORS` in `src/registry.ts`, re-exported via `src/indicators.ts`) is the
source of truth for how many indicators are tracked and which. No count is published here, because a
hardcoded one rots. It spans the fast, slow-bubble, pension and bottom tracks (F3, F6–F13, G1, EBP, R6, R7, CG, VT, EURC, FXH,
GT, GB, DISP, …). The tables below cover only the founding fast-track subset, grouped into
channels by the job they do. A trigger fires on the level *or* the velocity (the 20-trading-day
change), whichever is worse; R2–R4 are velocity-only.

The live AMBER and RED cut values live in the registry files
([src/registry.ts](../src/registry.ts) assembles `src/registry-{fred,price,composite,geo}.ts`), with the
reason for each in [indicator-cut-provenance.md](indicator-cut-provenance.md). The tables give only
the direction that counts as stress.

Financing (FIN) is the core channel. A confirmed F1 *or* F2 RED arms the `credit` escalator floor
([scoring.md](scoring.md)).

| ID | Name | Measures | Stress direction |
|---|---|---|---|
| F1 | HY OAS | High-yield credit spread (leads) | Spread widening |
| F2 | IG OAS | Investment-grade credit spread | Spread widening, by level or 20-day jump |
| F4 | Semis momentum (SMH) | Chip-sector trend, NVDA-confirmed | SMH below its MA200 with a falling 6-month return; RED also needs NVDA below its MA200 |

Leading-rate (RATE) covers interest-rate stress that leads recessions. It feeds the rates family, and
a WATCH-floor escalator fires when the channel base score reaches 2.

| ID | Name | Measures | Stress direction |
|---|---|---|---|
| R1 | Term spread 10y−3m | Yield-curve slope (inverts before recessions) | Falling toward and below zero (inversion) |
| R2 | 10y velocity | Long-rate shock | Fast rise |
| R3 | 2y velocity | Fed-path shock | Fast rise |
| R4 | 10y real-yield velocity | Real-rate shock | Fast rise |

Coincident indicators confirm rather than lead. VIX feeds the volatility family of the danger dial,
so it moves the band's position instead of front-running it.

| ID | Name | Measures | Stress direction |
|---|---|---|---|
| R5 | VIX | Equity-market fear gauge | Rising |

Context: F5 feeds the trend family of the danger dial. It is amber-only and never reads RED.

| ID | Name | Measures | Stress direction |
|---|---|---|---|
| F5 | Breadth (QQQ/QQQE) | Mega-cap concentration in the Nasdaq-100 | Ratio rising to its 12-month high (AMBER only, context) |

The rate indicators (R1–R4) come free from the US Federal Reserve (FRED). F1 and F2 (ICE credit
spreads) and R5 (VIX) are FRED ids whose owners bar redistribution, so `REFUSED_SERIES` refuses them
before any request and they degrade. The price ones (F4, F5) and R6 (MOVE, bond-market volatility;
registry + fast confirmer) read daily closes, which the code has no source for, so they degrade too.
The GEO channel is live as a hybrid of the auto G1 oil shock and manual flags (`geoBase` in
`src/alert-band.ts`). Only F7 (CAPE valuation) is still a reserved seam. Term definitions live in the
[glossary](glossary.md); the full rationale is in the [design doc](bigtech-crash-dashboard-design-v4.md) §4.
