// Characterization (ai-debt-sweep 7.5): the two /lab pointer crosshairs — the mode-2b replay chart
// (#replayCard, `svg.rp-chart`) and the episode-replay charts (#episodeReplay, `svg.erp-chart`) —
// pinned as the exact DOM-op log their pointermove / pointerleave / pointercancel listeners emit.
//
// `lab.js` runs DOM/`localStorage` side effects at import and can never be imported here (see
// lab.family-lag.test.js), so it is evaluated as a classic script in a `node:vm` context: its
// imports are replaced by inert absorbing stubs and its browser globals by fakes, no real global is
// touched. Only the DOM ids, the chart classes and `buildReplay` (the once-only #replayCard wiring)
// are reached by name; the listeners themselves are driven through the recorded addEventListener calls.
//
// Plain `.js` (like detail-chart.test.js) so vitest collects it while tsc skips it.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("./lab.js", import.meta.url), "utf8");

/** An inert value that absorbs every get / call / construct / set and never settles as a thenable. */
function absorber() {
  const p = new Proxy(function () {}, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === Symbol.iterator) return function* () {};
      if (k === "then") return () => {};
      return p;
    },
    apply: () => p,
    construct: () => p,
    set: () => true,
  });
  return p;
}

/** lab.js as a classic script: every `import { … } from "…";` dropped, its local names collected. */
function scriptOf(src) {
  const names = [];
  const body = src.replace(/^import\s*\{([\s\S]*?)\}\s*from\s*"[^"]+";/gm, (_m, list) => {
    for (const part of list.split(",")) {
      const local = part.trim().split(/\s+as\s+/).pop();
      if (local) names.push(local);
    }
    return "";
  });
  return { body, names };
}

/** A fake element recording every DOM write into `log` as `<name>.<op>(<args>)`. */
function fakeEl(name, log, extra = {}) {
  const attrs = {};
  const el = {
    name,
    attrs,
    setAttribute(k, v) {
      attrs[k] = String(v);
      log.push(`${name}.setAttribute(${k}, ${String(v)})`);
    },
    removeAttribute(k) {
      delete attrs[k];
      log.push(`${name}.removeAttribute(${k})`);
    },
  };
  // Descriptors, not a spread: a spread would freeze `extra`'s accessors (textContent) into plain values.
  return Object.defineProperties(el, Object.getOwnPropertyDescriptors(extra));
}

/** One chart: an `svg.<cls>` carrying `hover` (string | undefined) and, unless `noLayer`, a full hover layer. */
function fakeChart(name, cls, hover, log, { rect = { left: 100, top: 0, width: 720, height: 340 }, noLayer = false } = {}) {
  const parts = {};
  for (const c of [".xhair", ".hover-dot", ".hover-read-bg"]) parts[c] = fakeEl(`${name}${c}`, log);
  let text = "";
  parts[".hover-read"] = fakeEl(`${name}.hover-read`, log, {
    get textContent() {
      return text;
    },
    set textContent(v) {
      text = v;
      log.push(`${name}.hover-read.textContent=${v}`);
    },
    getBBox: () => ({ x: 10 + text.length, y: 20, width: 7 * text.length, height: 12 }),
  });
  const layer = noLayer ? null : fakeEl(`${name}.hover-layer`, log, { querySelector: (s) => parts[s] ?? null });
  const svg = {
    name,
    cls,
    dataset: hover === undefined ? {} : { hover },
    layer,
    querySelector: (s) => (s === ".hover-layer" ? layer : null),
    getBoundingClientRect: () => {
      log.push(`${name}.getBoundingClientRect()`);
      return rect;
    },
  };
  return svg;
}

/** A host element whose descendant charts are `charts`; listeners recorded by type. Any other member
 *  (classList, innerHTML, querySelector, … — the section/render code's) is an absorber. */
function fakeHost(id, charts) {
  const listeners = {};
  const host = {
    id,
    charts,
    listeners,
    addEventListener(type, fn) {
      (listeners[type] ??= []).push(fn);
    },
    querySelectorAll(sel) {
      if (sel === ".hover-layer") return charts.map((c) => c.layer).filter(Boolean);
      const m = /^svg\.([\w-]+)$/.exec(sel);
      return m ? charts.filter((c) => c.cls === m[1]) : [];
    },
  };
  return new Proxy(host, { get: (t, k) => (k in t ? t[k] : absorber()) });
}

/** Pointer event whose target sits inside `svg` (or in no chart when null). */
const pointer = (svg, clientX) => ({
  clientX,
  target: { closest: (sel) => (svg && sel === `svg.${svg.cls}` ? svg : null) },
});

/** Evaluate lab.js (top-level await ⇒ inside an async wrapper) against the hosts; resolves to `{ buildReplay }`
 *  once the module body has run to its end. The boot gate (`prefetchThenGate`) says "may view". */
async function loadLab(hosts) {
  const { body, names } = scriptOf(SRC);
  const store = new Map();
  const ctx = {
    document: new Proxy(absorber(), {
      get(t, k) {
        if (k === "getElementById") return (id) => hosts[id] ?? absorber();
        return t[k];
      },
    }),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    location: { search: "", href: "", pathname: "/lab", hash: "" },
    history: absorber(),
    fetch: () => new Promise(() => {}),
    setTimeout: () => 0,
    clearTimeout: () => {},
    URLSearchParams,
    console,
  };
  for (const n of names) ctx[n] = absorber();
  ctx.prefetchThenGate = async () => true;
  vm.createContext(ctx);
  return vm.runInContext(`(async () => {\n${body}\n;return { buildReplay };\n})()`, ctx, { filename: "lab.js" });
}

const day = (x, y, r) => ({ d: `d${x}`, x, y, r });
const PAYLOAD = JSON.stringify({ w: 720, h: 340, ml: 60, pw: 612, days: [day(70, 30, "day zero"), day(200, null, "gap day"), day(400, 120, "day two"), day(650, 5, "last")] });
const SHORT = JSON.stringify({ w: 720, h: 340, ml: 60, pw: 612, days: [day(80, 40, "short a"), day(300, 50, "short b")] });

/** Fire `type` on `host`'s recorded listeners and return the DOM-op log it produced. */
function fire(host, log, type, ev) {
  log.length = 0;
  for (const fn of host.listeners[type] ?? []) fn(ev);
  return [...log];
}

/** Every pointer scenario, run against one host whose first two charts are A and B (`cls`). */
function scenarios(host, log, A, B, other) {
  const out = {};
  // Letterbox: a 1000×340 rect at aspect 720/340 draws 720 wide, centred ⇒ xPad 140. x=500 lands on the
  // y-less gap day (dot hidden); x≥900 past the short payload B carries (erp: B skipped).
  for (const x of [0, 100, 160, 300, 420, 500, 650, 900, 2000]) out[`move A x=${x}`] = fire(host, log, "pointermove", pointer(A, x));
  out["move B x=420 (short payload)"] = fire(host, log, "pointermove", pointer(B, 420));
  out["move outside any chart"] = fire(host, log, "pointermove", pointer(null, 300));
  out["move over a chart of another class"] = fire(host, log, "pointermove", pointer(other, 300));
  out.pointerleave = fire(host, log, "pointerleave", { target: null });
  out.pointercancel = fire(host, log, "pointercancel", { target: null });
  // The parsed payload is cached on the node: a later data-hover rewrite is not re-read.
  A.dataset.hover = SHORT;
  out["move A x=900 after data-hover rewrite (cache)"] = fire(host, log, "pointermove", pointer(A, 900));
  return out;
}

function edgeScenarios(host, log, cls) {
  const mk = (name, hover, opts) => {
    const c = fakeChart(name, cls, hover, log, opts);
    host.charts.push(c);
    return c;
  };
  const noHover = mk("noHover", undefined);
  const badJson = mk("badJson", "{not json");
  const noDays = mk("noDays", JSON.stringify({ w: 720, h: 340, ml: 60, pw: 612, days: [] }));
  const noLayer = mk("noLayer", PAYLOAD, { noLayer: true });
  return {
    "no data-hover": fire(host, log, "pointermove", pointer(noHover, 300)),
    "unparseable data-hover": fire(host, log, "pointermove", pointer(badJson, 300)),
    "unparseable data-hover again (failure not cached)": fire(host, log, "pointermove", pointer(badJson, 300)),
    "empty days": fire(host, log, "pointermove", pointer(noDays, 300)),
    "no hover layer": fire(host, log, "pointermove", pointer(noLayer, 300)),
  };
}

describe("lab.js pointer crosshairs (characterization, sweep 7.5)", () => {
  it("episode replay (#episodeReplay, svg.erp-chart): every erp chart follows the same day index", async () => {
    const log = [];
    const rect = { left: 100, top: 0, width: 1000, height: 340 };
    const A = fakeChart("A", "erp-chart", PAYLOAD, log, { rect });
    const B = fakeChart("B", "erp-chart", SHORT, log, { rect });
    const other = fakeChart("other", "rp-chart", PAYLOAD, log, { rect });
    const host = fakeHost("episodeReplay", [A, B, other]);
    await loadLab({ episodeReplay: host });
    expect(Object.keys(host.listeners).sort()).toEqual(["change", "click", "pointercancel", "pointerleave", "pointermove"]);
    expect({ ...scenarios(host, log, A, B, other), ...edgeScenarios(host, log, "erp-chart") }).toMatchSnapshot();
  });

  it("mode-2b replay (#replayCard, svg.rp-chart, wired by buildReplay): only the hovered chart moves", async () => {
    const log = [];
    const rect = { left: 100, top: 0, width: 1000, height: 340 };
    const A = fakeChart("A", "rp-chart", PAYLOAD, log, { rect });
    const B = fakeChart("B", "rp-chart", SHORT, log, { rect });
    const other = fakeChart("other", "erp-chart", PAYLOAD, log, { rect });
    const host = fakeHost("replayCard", [A, B, other]);
    const lab = await loadLab({ replayCard: host });
    expect(host.listeners).toEqual({});
    lab.buildReplay();
    expect(Object.keys(host.listeners).sort()).toEqual(["change", "click", "pointercancel", "pointerleave", "pointermove"]);
    expect({ ...scenarios(host, log, A, B, other), ...edgeScenarios(host, log, "rp-chart") }).toMatchSnapshot();
  });
});
