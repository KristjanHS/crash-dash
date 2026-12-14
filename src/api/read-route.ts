/**
 * The read routes' shared shell: the `GET` entry (`readEntry`), the per-call query check (`readCall`) and the one
 * response rule for a body with redactable fields (`serveRedactable`). The cache policies and the param/limit
 * parsers they build on stay in `./http.ts`.
 */
import { readEnv, type Env } from "../config.js";
import { getStore, type ReadStore } from "../store.js";
import { rejectUnknownParams, VINTAGE_HEADERS } from "./http.js";
import { withoutNoDataIds } from "./no-data-ids.js";

type HeaderMap = Readonly<Record<string, string>>;

/** `serveRedactable`'s seam: the headers a 200 rides (default `VINTAGE_HEADERS`). A thunk is read only after the
 *  body settles, so a handler whose policy is decided while building the body (a store degrade) picks it then.
 *  A handler's own seams extend this type and are forwarded whole. */
export type RedactableOpts = { publicHeaders?: HeaderMap | (() => HeaderMap) };

/**
 * The one response rule for a read whose body carries redactable fields. The handler builds the FULL body;
 * every request is served `redact(raw)`, its no-data inputs counted but not listed (`withoutNoDataIds`), on `opts.publicHeaders` (default `VINTAGE_HEADERS`) — one shared edge copy,
 * whatever headers the request carries. A `Response` from `bodyP` (a 404, a 400) passes through untouched.
 */
export async function serveRedactable<T, R = T>(
  bodyP: T | Response | Promise<T | Response>,
  redact: (raw: T) => R,
  opts: RedactableOpts = {},
): Promise<Response> {
  const raw = await bodyP;
  if (raw instanceof Response) return raw;
  const headers = typeof opts.publicHeaders === "function" ? opts.publicHeaders() : opts.publicHeaders;
  return Response.json(withoutNoDataIds(redact(raw)), { headers: headers ?? VINTAGE_HEADERS });
}

/** One read call past its query check: `params` = the request's query (null on a direct call without a request),
 *  `serve` = the response rule for this call's body. */
export type ReadCall = {
  params: URLSearchParams | null;
  serve<T, R = T>(bodyP: T | Response | Promise<T | Response>, redact: (raw: T) => R, opts?: RedactableOpts): Promise<Response>;
};

/**
 * Opens one read call: the 400 when the request carries a param outside `allowed` (`rejectUnknownParams`, refused
 * before any store read), else the call's query and its response rule.
 */
export function readCall(request: Request | undefined, allowed: readonly string[]): ReadCall | Response {
  const params = request?.url ? new URL(request.url).searchParams : null;
  const unknown = params ? rejectUnknownParams(params, allowed) : null;
  if (unknown) return unknown;
  return { params, serve: serveRedactable };
}

/**
 * A read route's `GET`: the entry's ONE env read and a lazy read-only store, handed to `run` with the request.
 * The returned function is request-only, so a platform-passed 2nd argument can never be mistaken for a store.
 */
export function readEntry(
  run: (storeOf: () => ReadStore, request: Request | undefined, env: Env) => Promise<Response>,
): (request?: Request) => Promise<Response> {
  return async (request) => {
    const env = readEnv();
    return run(() => getStore("ro", env), request, env);
  };
}
