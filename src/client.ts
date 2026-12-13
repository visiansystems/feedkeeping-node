import { FeedkeepingError } from "./errors.js";
import { basename, mimeFromName } from "./mime.js";
import type {
  CancelledPost, CreatePostInput, CreatePostOptions, CreatePostResult, CreateProfileInput, FeedkeepingOptions,
  FileInput, HeldPost, ListPostsParams, Post, Profile, WaitForOptions,
} from "./types.js";
import { VERSION } from "./version.js";

const DEFAULT_BASE_URL = "https://feedkeeping.com/api";
const IN_FLIGHT = new Set(["queued", "publishing"]);

const env = (name: string): string | undefined =>
  typeof process !== "undefined" && process.env ? process.env[name] || undefined : undefined;

interface RequestOptions {
  method?: string;
  query?: Record<string, string | number | undefined>;
  json?: unknown;
  form?: FormData;
  signal?: AbortSignal;
}

/** True when `posts.create` held the post as a draft or for approval (HTTP 202) instead of creating it. */
export function isHeldPost(result: CreatePostResult): result is HeldPost {
  return typeof (result as HeldPost).approval_id === "string";
}

/**
 * Feedkeeping API client.
 *
 * ```ts
 * const fk = new Feedkeeping(); // reads FEEDKEEPING_KEY
 * const post = await fk.posts.create({ platforms: ["linkedin", "x"], caption: "Hello" });
 * ```
 */
export class Feedkeeping {
  readonly baseUrl: string;
  readonly posts: Posts;
  readonly profiles: Profiles;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: FeedkeepingOptions = {}) {
    const apiKey = options.apiKey ?? env("FEEDKEEPING_KEY");
    if (!apiKey) {
      throw new FeedkeepingError(0, "missing_api_key",
        "No API key. Pass { apiKey } or set FEEDKEEPING_KEY (create one in the dashboard under Agents and API).");
    }
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (!fetchImpl) throw new FeedkeepingError(0, "no_fetch", "No global fetch. Use Node 18+ or pass { fetch }.");
    this.apiKey = apiKey;
    this.baseUrl = (options.baseUrl ?? env("FEEDKEEPING_API_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 600_000;
    this.fetchImpl = fetchImpl;
    this.posts = new Posts(this);
    this.profiles = new Profiles(this);
  }

  /** Low-level request. Resolves to the parsed JSON body; throws {@link FeedkeepingError} for any non-2xx answer. */
  async request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

    const headers: Record<string, string> = { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json" };
    if (typeof window === "undefined") headers["User-Agent"] = `feedkeeping-node/${VERSION}`;
    let body: BodyInit | undefined;
    if (opts.form) body = opts.form;
    else if (opts.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(opts.json); }

    const signals = [opts.signal, this.timeoutMs > 0 ? AbortSignal.timeout(this.timeoutMs) : undefined].filter(Boolean) as AbortSignal[];
    const signal = signals.length > 1 ? anySignal(signals) : signals[0];

    let res: Response;
    try {
      res = await this.fetchImpl(url, { method: opts.method ?? "GET", headers, body, signal });
    } catch (e) {
      const name = (e as Error)?.name;
      if (name === "TimeoutError") throw new FeedkeepingError(0, "timeout", `No answer from ${url.host} within ${this.timeoutMs} ms.`, { cause: e });
      if (name === "AbortError") throw e;
      throw new FeedkeepingError(0, "connection_error", `Could not reach ${url.host}: ${(e as Error)?.message ?? e}`, { cause: e });
    }

    const text = await res.text();
    let parsed: unknown = undefined;
    if (text) { try { parsed = JSON.parse(text); } catch { /* not JSON */ } }
    if (!res.ok) {
      const err = (parsed as { error?: { code?: string; message?: string } } | undefined)?.error;
      throw new FeedkeepingError(res.status, err?.code ?? "http_error", err?.message ?? (res.statusText || `HTTP ${res.status}`), { body: parsed ?? text });
    }
    if (parsed === undefined) throw new FeedkeepingError(res.status, "invalid_response", "The API answered with something that is not JSON.", { body: text });
    return parsed as T;
  }
}

class Posts {
  constructor(private readonly client: Feedkeeping) {}

  /**
   * Publish now, or schedule with `scheduled_at`. Sends JSON for text posts and multipart/form-data when `files` are given.
   * Resolves to a {@link Post}, or to a {@link HeldPost} (HTTP 202) when it was saved as a draft or waits for approval;
   * tell them apart with {@link isHeldPost}.
   */
  async create(input: CreatePostInput, options: CreatePostOptions = {}): Promise<CreatePostResult> {
    const query = { async: options.async ? "1" : undefined };
    const post = normalise(input);
    if (!options.files?.length) {
      return this.client.request<CreatePostResult>("/v1/posts", { method: "POST", query, json: post, signal: options.signal });
    }
    const form = new FormData();
    for (const [k, v] of Object.entries(post)) {
      if (v === undefined || v === null) continue;
      if (k === "platforms") for (const p of v as string[]) form.append("platforms[]", p);
      else if (k === "options") form.set("options", JSON.stringify(v));
      else form.set(k, String(v));
    }
    for (const f of options.files) {
      const { blob, name } = await toBlob(f);
      form.append("media[]", blob, name);
    }
    return this.client.request<CreatePostResult>("/v1/posts", { method: "POST", query, form, signal: options.signal });
  }

  /** One post and each network's result. */
  get(id: string, options: { signal?: AbortSignal } = {}): Promise<Post> {
    return this.client.request<Post>(`/v1/posts/${encodeURIComponent(id)}`, options);
  }

  /** Recent posts, newest first. */
  async list(params: ListPostsParams = {}, options: { signal?: AbortSignal } = {}): Promise<Post[]> {
    const body = await this.client.request<{ data: Post[] }>("/v1/posts", { query: { status: params.status, limit: params.limit }, ...options });
    return body.data;
  }

  /** Cancel a scheduled post. Throws a 409 {@link FeedkeepingError} (`not_cancellable`) if it isn't scheduled. */
  cancel(id: string, options: { signal?: AbortSignal } = {}): Promise<CancelledPost> {
    return this.client.request<CancelledPost>(`/v1/posts/${encodeURIComponent(id)}`, { method: "DELETE", ...options });
  }

  /**
   * Poll a post until it has finished on every network (its status is no longer `queued` or `publishing`).
   * Use after `create(..., { async: true })`. A scheduled post resolves at once with status `scheduled`.
   */
  async waitFor(id: string, options: WaitForOptions = {}): Promise<Post> {
    const intervalMs = options.intervalMs ?? 3000;
    const timeoutMs = options.timeoutMs ?? 600_000;
    const end = Date.now() + timeoutMs;
    for (;;) {
      const post = await this.get(id, { signal: options.signal });
      if (!IN_FLIGHT.has(post.status)) return post;
      if (Date.now() + intervalMs > end) {
        throw new FeedkeepingError(0, "wait_timeout", `Post ${id} is still ${post.status} after ${Math.round(timeoutMs / 1000)}s.`, { body: post });
      }
      await sleep(intervalMs, options.signal);
    }
  }
}

class Profiles {
  constructor(private readonly client: Feedkeeping) {}

  /** Your brands and their connected accounts. */
  async list(options: { signal?: AbortSignal } = {}): Promise<Profile[]> {
    return (await this.client.request<{ data: Profile[] }>("/v1/profiles", options)).data;
  }

  /** Create a brand. Connect its accounts afterwards in the dashboard. */
  create(input: CreateProfileInput, options: { signal?: AbortSignal } = {}): Promise<Profile> {
    return this.client.request<Profile>("/v1/profiles", { method: "POST", json: input, ...options });
  }
}

function normalise(input: CreatePostInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined || v === null) continue;
    out[k] = v instanceof Date ? v.toISOString() : v;
  }
  return out;
}

async function toBlob(f: FileInput): Promise<{ blob: Blob; name: string }> {
  if (typeof f === "string") {
    const name = basename(f);
    const type = mimeFromName(name);
    const fs = (await import("node:fs")) as typeof import("node:fs") & {
      openAsBlob?: (path: string, options?: { type?: string }) => Promise<Blob>;
    };
    // openAsBlob (Node 19.8+) reads the file from disk as it is sent instead of loading it all into memory.
    const blob = typeof fs.openAsBlob === "function"
      ? await fs.openAsBlob(f, { type })
      : new Blob([new Uint8Array(await fs.promises.readFile(f))], { type });
    return { blob, name };
  }
  if (isBlob(f)) {
    const name = (f as File).name || "file";
    return { blob: withType(f, f.type || mimeFromName(name)), name };
  }
  if (f && typeof f === "object" && "data" in f && f.name) {
    const type = f.type || (isBlob(f.data) ? f.data.type : "") || mimeFromName(f.name);
    const blob = isBlob(f.data) ? withType(f.data, type) : new Blob([f.data instanceof ArrayBuffer ? f.data : new Uint8Array(f.data)], { type });
    return { blob, name: f.name };
  }
  throw new TypeError("Each file must be a path, a Blob/File, or { data, name, type? }.");
}

function isBlob(v: unknown): v is Blob {
  return typeof Blob !== "undefined" && v instanceof Blob;
}

function withType(blob: Blob, type: string): Blob {
  return blob.type === type || !type ? blob : blob.slice(0, blob.size, type);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(signal!.reason); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function anySignal(signals: AbortSignal[]): AbortSignal {
  const any = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  if (any) return any(signals);
  const ctrl = new AbortController();
  for (const s of signals) {
    if (s.aborted) { ctrl.abort(s.reason); break; }
    s.addEventListener("abort", () => ctrl.abort(s.reason), { once: true });
  }
  return ctrl.signal;
}
