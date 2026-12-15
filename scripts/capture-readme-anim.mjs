// README animations of /overview against the MOCK preview: docs/img/families.gif + docs/img/danger-ledger.gif.
// Three hand-written states per GIF are served over the mock's /api/lab (ledger: calm → tech scare → credit stress;
// board: calm → rates scare → credit stress; both back to calm), the page repaints in place, and rows glide /
// colours fade frame by frame. The states are illustrative, not data.
//
//   npm run preview   # in another shell (port 4321)
//   npm run shot:readme:anim
//
// Requires the Playwright browser once (npx playwright install chromium) and ffmpeg on PATH or at FFMPEG.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { DISMISS_KEY } from "../public/disclaimer.js";

const BASE = process.env.SHOT_BASE || "http://localhost:4321";
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const HOLD_MS = 3000;
const STEP_MS = 60; // GIF delays are whole centiseconds: 6 cs per glide frame
const GLIDE_FRAMES = 25;
const GLIDE_MS = GLIDE_FRAMES * STEP_MS;
const MAX_BYTES = 3_000_000;
const img = (name) => fileURLToPath(new URL(`../docs/img/${name}`, import.meta.url));

// Per state: leg → [danger, {family: cellState}], family → state, the dial's band + systemic bump, and the leg
// pickHeld (danger-deadband.ts) holds over LEG_SENSITIVITY × danger: buffer 0 rising, 0.168 falling (→ calm).
const STATES = [
  {
    id: "calm",
    legs: {
      Value: [0.16], "ex-US": [0.14], EM: [0.13], Semis: [0.12], "S&P IT": [0.11],
      "EU-Fin": [0.1], "S&P 500": [0.09], Health: [0.07], Staples: [0.05],
    },
    families: {},
    bump: 0,
    band: { lo: 1, hi: 3 },
    held: "Semis",
  },
  {
    id: "tech",
    legs: {
      Semis: [0.58, { vl: "lit", uT: "lit", cr: "elev" }],
      "S&P IT": [0.52, { vl: "lit", uT: "elev", cr: "elev" }],
      "S&P 500": [0.34, { vl: "elev", uT: "elev" }],
      EM: [0.22, { cr: "elev" }],
      "ex-US": [0.18], Value: [0.15], "EU-Fin": [0.12], Health: [0.08], Staples: [0.05],
    },
    families: { volatility: "RED", trend: "AMBER", credit: "AMBER" },
    bump: 0,
    band: { lo: 2, hi: 5 },
    held: "Value",
  },
  {
    id: "credit",
    legs: {
      "EU-Fin": [0.72, { cr: "lit", rt: "elev", xa: "elev" }],
      "ex-US": [0.55, { cr: "lit", xa: "elev" }],
      Semis: [0.4, { cr: "elev", vl: "elev" }],
      EM: [0.38, { cr: "lit", xa: "elev" }],
      Value: [0.33, { cr: "elev", rt: "elev" }],
      "S&P IT": [0.3, { cr: "elev" }],
      "S&P 500": [0.25, { cr: "elev" }],
      Health: [0.12], Staples: [0.09],
    },
    families: { credit: "RED", "cross-asset": "AMBER", rates: "AMBER", volatility: "AMBER" },
    bump: 0.5,
    band: { lo: 6, hi: 9 },
    held: "Staples",
  },
];

// computeT1Dial's arithmetic (t1dial.ts) at a coincident depth of firing/3: band floor 1 + 3·L, ● = round(rung).
function dialOf(s) {
  const firing = (keys) => keys.filter((k) => s.families[k]).length;
  const leadingFiring = firing(["credit", "rates"]);
  const coincidentFiring = firing(["volatility", "cross-asset", "trend"]);
  const positionP = coincidentFiring / 3;
  let rung = Math.min(9, 1 + 3 * leadingFiring + 2 * positionP + s.bump);
  // Two-key caps: unfired ≤ rung 5, unprimed ≤ rung 3 (rungs 7–9 need both).
  if (!coincidentFiring) rung = Math.min(rung, 5);
  if (!leadingFiring) rung = Math.min(rung, 3);
  const dangerScore = (rung - 1) / 8;
  const regime = ["Calm", "Caution", "Stress", "Crisis"][Math.min(3, Math.floor(dangerScore / 0.25))];
  return {
    leadingFiring, coincidentFiring, coincidentP: positionP, positionP, systemicBump: s.bump, rung,
    targetRung: Math.round(rung), band: s.band, dangerScore, regime, headline: `${regime} (illustrative)`,
  };
}
// The board GIF shows the families board as a run of this code serves it: each family keeps only the members its
// default feeds fill (hand-listed), and a family left with none is "no feed". Its states reuse the ledger's legs
// (off screen); with no coincident family fed, the dial caps at rung 5 and cross-asset's systemic bump is 0.
const BOARD_IDS = new Set(["F3", "EBP", "R1", "R2", "R3", "R4", "R7", "R8", "EURC", "ESTR", "G1"]);
const BOARD_STATES = [
  { ...STATES[0], board: true, id: "board-calm", families: {} },
  { ...STATES[1], board: true, id: "board-rates", families: { rates: "AMBER" } },
  { ...STATES[2], board: true, id: "board-credit", bump: 0, families: { credit: "RED", rates: "AMBER", geopolitics: "AMBER" } },
];
const ALL_STATES = [...STATES, ...BOARD_STATES];
for (const s of ALL_STATES) s.dial = dialOf(s);
const firedAt = (s) => `2026-06-28T05:00:0${ALL_STATES.indexOf(s)}.000Z`;

/** The board's panel as a run of this code serves it: unfed members dropped, a family with none not live. */
function boardPanel(f) {
  const members = f.members.filter((m) => BOARD_IDS.has(m.id));
  const live = members.length > 0;
  return { ...f, members, live, absent: f.absent + f.members.length - members.length, ...(live ? {} : { state: null, firing: false, contribution: null }) };
}

function labFor(base, s) {
  const lab = structuredClone(base);
  for (const row of lab.field.legRows) {
    const [danger, cells = {}] = s.legs[row.sleeve];
    row.danger = danger;
    row.subDangers = { earlyWarn: { kind: "scored", value: danger }, stressNow: { kind: "scored", value: danger * 0.6 } };
    for (const c of row.cells) if (c.cellState !== "na") c.cellState = cells[c.family] || "calm";
    const lit = Object.keys(cells).length;
    row.familiesLit = { earlyWarn: { lit: Math.min(lit, 2), of: 2 }, stressNow: { lit: Math.max(0, lit - 2), of: 2 } };
  }
  lab.field.held = lab.field.legRows.find((r) => r.sleeve === s.held);
  lab.field.band = s.band;
  if (s.board) {
    lab.globalFamilies = lab.globalFamilies.map(boardPanel);
    if (lab.dialFamilies) lab.dialFamilies = lab.dialFamilies.map(boardPanel);
  }
  for (const list of [lab.globalFamilies, lab.dialFamilies]) {
    for (const f of list || []) {
      if (!f.live) continue;
      const st = s.families[f.key] || "GREEN";
      f.state = st;
      f.firing = st !== "GREEN";
      // One member carries the family's state, so the card names what drives it.
      f.members.forEach((m, i) => (m.state = i === 0 ? st : "GREEN"));
    }
  }
  lab.firingCount = lab.globalFamilies.filter((f) => f.firing).length;
  Object.assign(lab.t1dial, s.dial);
  lab.firedAt = firedAt(s);
  return lab;
}

// In-page: snapshot the keyed boxes and colours, repaint, then build paused FLIP + colour animations.
const SNAP = ({ keySel, keyOf }) => {
  const props = ["color", "backgroundColor", "borderColor"];
  const out = {};
  for (const el of document.querySelectorAll(keySel)) {
    // The held markers come and go with the held leg; leave them out so the shapes still match.
    const desc = [el, ...el.querySelectorAll("*")].filter((d) => !d.closest(".held-mk, .held-tag"));
    out[keyOf(el)] = {
      top: el.getBoundingClientRect().top,
      shape: desc.map((d) => d.tagName).join(","),
      styles: desc.map((d) => {
        const cs = getComputedStyle(d);
        return { ...Object.fromEntries(props.map((p) => [p, cs[p]])), width: d.getBoundingClientRect().width };
      }),
    };
  }
  return out;
};

const ANIMATE = ({ keySel, keyOf, before, fadeSel, ms }) => {
  const props = ["color", "backgroundColor", "borderColor"];
  const anims = [];
  const opts = { duration: ms, easing: "ease-in-out", fill: "both" };
  for (const el of document.querySelectorAll(keySel)) {
    const b = before[keyOf(el)];
    if (!b) continue;
    const dy = b.top - el.getBoundingClientRect().top;
    if (Math.abs(dy) > 0.5) anims.push(el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], opts));
    const desc = [el, ...el.querySelectorAll("*")].filter((d) => !d.closest(".held-mk, .held-tag"));
    if (desc.map((d) => d.tagName).join(",") !== b.shape) continue;
    desc.forEach((d, i) => {
      const cs = getComputedStyle(d);
      const from = {};
      const to = {};
      for (const p of props) if (cs[p] !== b.styles[i][p]) [from[p], to[p]] = [b.styles[i][p], cs[p]];
      const w = d.getBoundingClientRect().width;
      // Bar fills grow/shrink; only elements sized by their own style (inline width) are tweened.
      if (d.style.width && Math.abs(w - b.styles[i].width) > 0.5) [from.width, to.width] = [`${b.styles[i].width}px`, `${w}px`];
      if (Object.keys(from).length) anims.push(d.animate([from, to], opts));
    });
  }
  for (const el of document.querySelectorAll(fadeSel)) anims.push(el.animate([{ opacity: 0.25 }, { opacity: 1 }], opts));
  anims.forEach((a) => a.pause());
  window.__anims = anims;
};

const SEEK = (t) => window.__anims.forEach((a) => (a.currentTime = t));
const FINISH = () => window.__anims.forEach((a) => a.cancel());

const VIEWS = [
  {
    out: "danger-ledger.gif",
    sel: "#dangerField",
    // The attribution row glides from under the old held leg to under the new one; its text fades in.
    keySel: "#dfGrid tr.df-row, #dfGrid tr.df-attrib",
    keyOf: (el) => (el.classList.contains("df-attrib") ? "attrib" : el.querySelector(".sleeve-name")?.textContent),
    fadeSel: "#dfGrid tr.df-attrib > td > *",
    states: STATES,
  },
  {
    out: "families.gif",
    sel: "#familiesBoard",
    keySel: "#tiles .tile",
    keyOf: (el) => el.dataset.key,
    fadeSel: "#nothing",
    states: BOARD_STATES,
  },
];

async function capture(page, view, dir) {
  const frames = []; // [png path, ms]
  const fn = (s) => `(${s})`;
  const keyArgs = `{ keySel: ${JSON.stringify(view.keySel)}, keyOf: ${view.keyOf.toString()} }`;
  let n = 0;
  const shot = async (ms) => {
    const p = join(dir, `${view.out}-${String(n++).padStart(4, "0")}.png`);
    await page.locator(view.sel).screenshot({ path: p });
    frames.push([p, ms]);
  };
  const states = view.states;
  await show(page, states[0]);
  for (let i = 0; i < states.length; i++) {
    await shot(HOLD_MS);
    const next = states[(i + 1) % states.length];
    const before = await page.evaluate(`${fn(SNAP)}(${keyArgs})`);
    await show(page, next);
    await page.evaluate(
      `${fn(ANIMATE)}({ ...${keyArgs}, before: ${JSON.stringify(before)}, fadeSel: ${JSON.stringify(view.fadeSel)}, ms: ${GLIDE_MS} })`,
    );
    for (let k = 0; k < GLIDE_FRAMES; k++) {
      await page.evaluate(`${fn(SEEK)}(${k * STEP_MS})`);
      await shot(STEP_MS);
    }
    await page.evaluate(`${fn(FINISH)}()`);
  }
  return frames;
}

const pageErrors = [];
let current;
async function show(page, s) {
  if (current === s) return;
  current = s;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  // Two states can share a regime (the ledger's calm, then the board's), so the stub-tile count must match too.
  await page.waitForFunction(
    ([r, stubs]) =>
      document.querySelector("#regime")?.textContent.includes(r) && document.querySelectorAll("#tiles .tile.s").length === stubs,
    [s.dial.regime, s.board ? 4 : 0],
  );
  await check(page, s);
}

// render() paints the families board and then the ledger in one task, so the ledger is current once #regime is.
async function check(page, s) {
  if (pageErrors.length) throw new Error(`state ${s.id}: page error: ${pageErrors.join(" | ")}`);
  const got = await page.evaluate(() => ({
    held: document.querySelector("#dfGrid tr.df-row.held .sleeve-name")?.textContent,
    attrib: document.querySelector("#dfGrid.show-attrib tr.df-row.held + tr.df-attrib")?.textContent,
  }));
  if (got.held !== s.held) throw new Error(`state ${s.id}: the ledger holds ${got.held}, want ${s.held}`);
  if (got.attrib === undefined) throw new Error(`state ${s.id}: no expanded attribution row under the held leg`);
  if (got.attrib.includes("held from the prior close")) {
    throw new Error(`state ${s.id}: ${s.held} is outside rungs ${s.band.lo}-${s.band.hi} - the attribution says "held from the prior close"`);
  }
}

async function encode(frames, out, dir) {
  const list = join(dir, `${out}.txt`);
  // framerate 100: PNG timestamps tick in centiseconds (default 1/25 s turns 6 cs into 4/8). The last
  // frame's duration is ignored by concat and set by -final_delay, so no duplicate trailing entry.
  const body = frames.map(([p, ms]) => `file '${p}'\noption framerate 100\nduration ${ms / 1000}\n`).join("");
  await writeFile(list, `ffconcat version 1.0\n${body}`);
  const filter = "split[a][b];[a]palettegen=stats_mode=diff:max_colors=128[p];[b][p]paletteuse=dither=none:diff_mode=rectangle";
  const finalDelay = String(frames.at(-1)[1] / 10);
  execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-vf", filter, "-loop", "0", "-final_delay", finalDelay, img(out)]);
}

const baseLab = await (await fetch(`${BASE}/api/lab?hist=20`)).json();
const baseStatus = await (await fetch(`${BASE}/api/status`)).json();
const browser = await chromium.launch();
const dir = await mkdtemp(join(tmpdir(), "readme-anim-"));
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1400 }, deviceScaleFactor: 1 });
  await page.addInitScript((k) => localStorage.setItem(k, "1"), DISMISS_KEY);
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.route("**/api/lab*", (r) => r.fulfill({ json: labFor(baseLab, current) }));
  await page.route("**/api/status*", (r) => r.fulfill({ json: { ...baseStatus, verdict: { ...baseStatus.verdict, firedAt: firedAt(current) } } }));
  current = STATES[0];
  const res = await page.goto(`${BASE}/overview`, { waitUntil: "networkidle" });
  if (!res?.ok()) throw new Error(`GET ${BASE}/overview → HTTP ${res?.status()}`);
  await page.waitForSelector("#dangerField td.sig[data-tip]");
  // Open the held leg's attribution once; the grid re-applies it on every repaint.
  await page.click("#dfGrid .df-row.held.has-attrib");
  await page.waitForSelector("#dfGrid.show-attrib");
  await check(page, current);
  await mkdir(fileURLToPath(new URL("../docs/img/", import.meta.url)), { recursive: true });
  // While a view records, both panels keep their tallest height over that view's states (own background), so
  // frames match in size and the families board's height can't shift the ledger below it. Measured unpinned.
  const tallest = VIEWS.map(() => VIEWS.map(() => 0));
  for (const [i, v] of VIEWS.entries()) {
    for (const s of v.states) {
      await show(page, s);
      for (const [j, w] of VIEWS.entries()) tallest[i][j] = Math.max(tallest[i][j], (await page.locator(w.sel).boundingBox()).height);
    }
  }
  const pin = (i) => VIEWS.map((w, j) => `${w.sel}{box-sizing:border-box!important;min-height:${Math.ceil(tallest[i][j])}px!important}`).join("\n");
  const css = [];
  // Rows gliding past each other stay opaque, so their text never overlaps. On the row, not its cells:
  // the empty-signal cell (.sg-na) is itself translucent.
  const panel = await page.evaluate(() => getComputedStyle(document.querySelector("#dangerField")).backgroundColor);
  css.push(`#dfGrid tbody tr.df-row:not(.held){background-color:${panel}!important}`);
  // Rows paint over the attribution row, whose fading children would otherwise stack above a gliding row.
  css.push("#dfGrid tbody tr.df-row{position:relative;z-index:1}");
  await page.addStyleTag({ content: css.join("\n") });
  const pinTag = await page.addStyleTag({ content: "/* pin */" });
  for (const [i, view] of VIEWS.entries()) {
    await pinTag.evaluate((el, text) => (el.textContent = text), pin(i));
    const frames = await capture(page, view, dir);
    await encode(frames, view.out, dir);
    const { size } = await stat(img(view.out));
    console.log(`${view.sel} → ${img(view.out)} (${size} bytes, ${frames.length} frames)`);
    if (size > MAX_BYTES) throw new Error(`${view.out}: ${size} bytes exceeds the ${MAX_BYTES}-byte README budget`);
  }
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}
