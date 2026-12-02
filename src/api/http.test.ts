/**
 * Unit pins for the shared read-API header policies (src/api/http.ts) and the response rule (src/api/read-route.ts). The handler suites
 * prove where each policy is SERVED; this file pins what each policy SAYS, so a retune of
 * one constant cannot silently change the negotiated edge behaviour of every consumer.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

import {
  DEGRADED_HEADERS,
  VINTAGE_HEADERS,
  VINTAGE_TAG,
  parseLimit,
  rejectUnknownParams,
} from "./http.js";
import { readCall, serveRedactable } from "./read-route.js";

describe("serveRedactable — redact(raw) to every request, on the handler's headers", () => {
  type Body = { level: number | null };
  const redact = (): Body => ({ level: null });
  const serve = async (publicHeaders?: Record<string, string> | (() => Record<string, string>)) => {
    const res = await serveRedactable(Promise.resolve<Body>({ level: 7 }), redact, publicHeaders ? { publicHeaders } : undefined);
    return { cache: res.headers.get("Cache-Control"), tag: res.headers.get("Vercel-Cache-Tag"), body: (await res.json()) as Body };
  };

  test("the redacted body rides the vintage default, or the handler's headers (a thunk read once the body settles)", async () => {
    expect(await serve()).toEqual({ cache: VINTAGE_HEADERS["Cache-Control"], tag: VINTAGE_TAG, body: { level: null } });
    expect(await serve(DEGRADED_HEADERS)).toEqual({ cache: DEGRADED_HEADERS["Cache-Control"], tag: VINTAGE_TAG, body: { level: null } });
    expect(await serve(() => DEGRADED_HEADERS)).toEqual({ cache: DEGRADED_HEADERS["Cache-Control"], tag: VINTAGE_TAG, body: { level: null } });
  });

  test("a Response from the body passes through untouched", async () => {
    const notFound = Response.json({ error: "none" }, { status: 404 });
    expect(await serveRedactable(Promise.resolve<Body | Response>(notFound), redact)).toBe(notFound);
  });
});

describe("DEGRADED_HEADERS (P12.d - negative caching for store-degraded 200s)", () => {
  test("keeps the vintage tag, so the cron's purge still reaches a degraded copy early", () => {
    expect(DEGRADED_HEADERS["Vercel-Cache-Tag"]).toBe(VINTAGE_TAG);
    expect(VINTAGE_HEADERS["Vercel-Cache-Tag"]).toBe(VINTAGE_TAG);
  });
  test("stays CDN-cached: a degraded 200 still carries an s-maxage", () => {
    expect(DEGRADED_HEADERS["Cache-Control"]).toMatch(/s-maxage=\d+/);
  });
});

describe("rejectUnknownParams (S-1 cache-key canonicalisation)", () => {
  test("an unknown param (?cb=) is refused: 400, no-store, naming the param - it cannot mint an edge key", async () => {
    const res = rejectUnknownParams(new URLSearchParams("id=F1&cb=123"), ["id"]);
    expect(res).not.toBeNull();
    expect(res!.status).toBe(400);
    expect(res!.headers.get("Cache-Control")).toBe("no-store");
    expect(((await res!.json()) as { error: string }).error).toContain('"cb"');
  });

  test("every-param-known passes through as null; a no-param request passes an EMPTY allowlist", () => {
    expect(rejectUnknownParams(new URLSearchParams("id=F1&limit=5"), ["id", "limit"])).toBeNull();
    expect(rejectUnknownParams(new URLSearchParams(), [])).toBeNull();
  });

  test("an EMPTY allowlist refuses any param at all", () => {
    expect(rejectUnknownParams(new URLSearchParams("cb=1"), [])?.status).toBe(400);
  });
});

describe("parseLimit (`?limit=` parse + clamp shared by /series and /meta)", () => {
  const opts = { def: 50, max: 500 };

  test("absent ⇒ the default; an in-range integer, both bounds included, passes through as a number", () => {
    expect(parseLimit(null, opts)).toBe(opts.def);
    expect(parseLimit("1", opts)).toBe(1);
    expect(parseLimit("120", opts)).toBe(120);
    expect(parseLimit(String(opts.max), opts)).toBe(opts.max);
  });

  test.each(["0", String(opts.max + 1), "2.5", "abc", "", "-3"])("limit=%j is refused: an uncached 400 naming the allowed range", async (raw) => {
    const res = parseLimit(raw, opts);
    expect(res).toBeInstanceOf(Response);
    const r = res as Response;
    expect(r.status).toBe(400);
    expect(r.headers.get("Cache-Control")).toBeNull(); // a bad request must not mint an edge copy
    expect(((await r.json()) as { error: string }).error).toBe(`limit must be an integer in 1..${opts.max}`);
  });
});

describe("readCall — the query check, then the call's params and response rule", () => {
  test("a param outside the allowed set is the 400 (`auth` included: no param is implicitly known)", () => {
    for (const qs of ["cb=1", "auth=1"]) {
      const res = readCall(new Request(`https://x/api/status?${qs}`), []);
      expect(res instanceof Response && res.status, qs).toBe(400);
    }
  });

  test("an allowed query opens the call: its params, and `serve` answers redact(raw)", async () => {
    const call = readCall(new Request("https://x/api/lab?hist=20"), ["hist"]);
    if (call instanceof Response) throw new Error("expected an open call");
    expect(call.params?.get("hist")).toBe("20");
    expect(await (await call.serve({ level: 7 }, () => ({ level: null }))).json()).toEqual({ level: null });
    const direct = readCall(undefined, []);
    expect(direct instanceof Response ? "400" : direct.params).toBeNull();
  });
});

// Static scan: every read handler with redactable fields serves through the response rule (`serveRedactable`,
// directly or as the call's `.serve(`), and no live handler reads a request credential, so every request is
// served the same body. The roster is explicit: a new redactable handler appends one entry.
describe("every redactable read serves through the response rule, credential-blind (static scan)", () => {
  const ROSTER = ["api/exposure.ts", "api/indicators.ts", "api/lab.ts", "api/replay.ts", "api/series.ts", "api/status.ts", "src/api/meta-views.ts"];
  const REPO = fileURLToPath(new URL("../..", import.meta.url));
  /** Code text with block comments and `//`-opened lines removed (prose naming a symbol never counts). */
  const codeOf = (rel: string): string =>
    readFileSync(join(REPO, rel), "utf8")
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("//")) // first: a `//` line naming `api/*` must not open a block
      .join("\n")
      .replace(/\/\*[\s\S]*?\*\//g, "");
  const liveTs = (dir: string): string[] =>
    (readdirSync(join(REPO, dir), { recursive: true }) as string[])
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.includes("test-helpers"))
      .map((f) => `${dir}/${f}`);
  // `src/api/read-route.ts` defines the rule — its own definitions are not handler calls.
  const live = [...liveTs("api"), ...liveTs("src/api"), ...liveTs("src/api-routes")].filter((f) => f !== "src/api/read-route.ts");
  const calling = (re: RegExp): string[] => live.filter((f) => re.test(codeOf(f)));

  test("the roster is exactly the live files serving through the response rule", () => {
    expect(live, "a broken walker must not pass empty").toEqual(expect.arrayContaining(ROSTER));
    expect(live.some((f) => f.startsWith("src/api-routes/")), "the handler-logic dir is walked").toBe(true);
    expect(calling(/\bserveRedactable\(|\.serve\(/).sort()).toEqual([...ROSTER].sort());
  });

  // `authorization` is the bearer header; `"auth"` the old cache-key param. Both absent from live handler code
  // (comments excluded) ⇒ no request header or param can change what a read serves.
  test("no live handler file reads the authorization header or an `auth` param", () => {
    expect(calling(/\bauthorization\b|["']auth["']/)).toEqual([]);
  });
});
