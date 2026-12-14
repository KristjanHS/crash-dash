/**
 * The served body names an input only when it has data: an input whose feed holds no observation is counted
 * (`absent`, `feedsLagging`) but never listed. `serveRedactable` applies it to every body it serves; a body
 * without feed-lag rows passes through untouched.
 */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const rows = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** The request's own words, echoed back: a scenario's `?s=` states, member overrides and knobs. */
const ECHO_KEYS: ReadonlySet<string> = new Set(["states", "members", "knobs"]);

/** Ids of the inputs `body` reports as holding no observation at all. A feed that is only late keeps its age, so
 *  it is never one of them. Without a freshness stamp `/api/lab` has no rows: its absent ids stand in. */
function noDataIds(body: Obj): ReadonlySet<string> {
  const unmeasured = new Set(strings(body.unmeasuredFeedIds));
  const ids = rows(body.feedLag)
    // `/api/lab` rows carry a label; `/api/status` rows do not, and theirs has no age when the feed is empty.
    .filter((r) => (r.label !== undefined ? r.label === "NO-DATA" : r.age === null && !unmeasured.has(String(r.id))))
    .map((r) => String(r.id));
  if (body.freshnessMissing === true)
    for (const k of ["families", "globalFamilies", "dialFamilies"]) for (const f of rows(body[k])) ids.push(...strings(f.absentIds));
  return new Set(ids);
}

/** A band note's "computed without A, B (not reporting)" less the listed ids; the whole clause goes with the last one. */
const noteWithout = (note: string, ids: ReadonlySet<string>): string =>
  note.replace(/( - |; )computed without (.+?) \(not reporting\)/, (_m, sep: string, list: string) => {
    const left = list.split(", ").filter((id) => !ids.has(id));
    return left.length > 0 ? `${sep}computed without ${left.join(", ")} (not reporting)` : "";
  });

/** `v` without the listed ids: id strings and rows carrying one leave their array, id keys leave their object. */
function omit(v: unknown, ids: ReadonlySet<string>): unknown {
  const listed = (x: unknown): boolean => (typeof x === "string" ? ids.has(x) : isObj(x) && typeof x.id === "string" && ids.has(x.id));
  if (Array.isArray(v)) return v.filter((x) => !listed(x)).map((x) => omit(x, ids));
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, x] of Object.entries(v)) if (!ids.has(k)) out[k] = k === "note" && typeof x === "string" ? noteWithout(x, ids) : omit(x, ids);
  return out;
}

/** `body` without the ids of its no-data inputs; every count stays as built. */
export function withoutNoDataIds<T>(body: T): T {
  if (!isObj(body)) return body;
  const ids = noDataIds(body);
  if (ids.size === 0) return body;
  const out: Obj = {};
  for (const [k, v] of Object.entries(body)) out[k] = ECHO_KEYS.has(k) ? v : omit(v, ids);
  // A coverage entry names the inputs a verdict rests on; with none left to name there is nothing to say.
  if (Array.isArray(body.coverage)) out.coverage = rows(out.coverage).filter((c) => !Array.isArray(c.members) || c.members.length > 0);
  return out as T;
}
