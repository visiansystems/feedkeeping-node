import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { File as NodeFile } from "node:buffer";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import Default, { Feedkeeping, FeedkeepingError, isHeldPost, PLATFORMS, VERSION, type Post } from "../src/index.js";

// Node 18 has File in node:buffer only; Node 20+ has it globally.
const FileCtor = (globalThis.File ?? NodeFile) as typeof File;

interface Call { url: URL; init: RequestInit }

function mockFetch(...responses: Array<{ status?: number; body?: unknown; raw?: string } | Error>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: URL | string, init: RequestInit = {}) => {
    calls.push({ url: new URL(String(url)), init });
    const r = responses.length > 1 ? responses.shift()! : responses[0];
    if (r instanceof Error) throw r;
    const text = r.raw ?? (r.body === undefined ? "" : JSON.stringify(r.body));
    return new Response(text, { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const POST: Post = {
  id: "post_1", status: "published", profile: "default", title: null, caption: "Hello", platforms: ["discord"], media: [],
  scheduled_at: null, created_at: "2026-01-01T00:00:00.000Z", published_at: "2026-01-01T00:00:01.000Z",
  results: { discord: { ok: true, status: "published", url: "https://discord.com/x", error: null } },
};

const client = (m: ReturnType<typeof mockFetch>, extra = {}) =>
  new Feedkeeping({ apiKey: "fk_live_test", baseUrl: "https://api.test/api", fetch: m.fetch, ...extra });

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "fk-sdk-")); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("constructor", () => {
  it("reads FEEDKEEPING_KEY and FEEDKEEPING_API_URL from the environment", async () => {
    vi.stubEnv("FEEDKEEPING_KEY", "fk_live_env");
    vi.stubEnv("FEEDKEEPING_API_URL", "http://localhost:9999/api/");
    const m = mockFetch({ body: { data: [] } });
    const fk = new Feedkeeping({ fetch: m.fetch });
    expect(fk.baseUrl).toBe("http://localhost:9999/api");
    await fk.profiles.list();
    expect(m.calls[0].url.href).toBe("http://localhost:9999/api/v1/profiles");
    expect((m.calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer fk_live_env");
  });

  it("defaults to the production URL", () => {
    vi.stubEnv("FEEDKEEPING_API_URL", "");
    expect(new Feedkeeping({ apiKey: "k" }).baseUrl).toBe("https://feedkeeping.com/api");
  });

  it("throws without a key", () => {
    vi.stubEnv("FEEDKEEPING_KEY", "");
    expect(() => new Feedkeeping()).toThrow(FeedkeepingError);
    try { new Feedkeeping(); } catch (e) { expect((e as FeedkeepingError).code).toBe("missing_api_key"); }
  });

  it("has a default export and a version that matches package.json", () => {
    expect(Default).toBe(Feedkeeping);
    expect(VERSION).toBe(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
    expect(PLATFORMS).toContain("google-business");
  });
});

describe("posts.create", () => {
  it("sends JSON for text posts", async () => {
    const m = mockFetch({ status: 201, body: POST });
    const post = await client(m).posts.create({
      platforms: ["discord", "linkedin"], caption: "Hello", options: { linkedin: { first_comment: "Docs" } },
      scheduled_at: new Date("2030-01-15T09:00:00Z"), title: undefined,
    });
    expect(post).toEqual(POST);
    const { url, init } = m.calls[0];
    expect(init.method).toBe("POST");
    expect(url.pathname).toBe("/api/v1/posts");
    expect(url.search).toBe("");
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers.Authorization).toBe("Bearer fk_live_test");
    expect(headers["User-Agent"]).toBe(`feedkeeping-node/${VERSION}`);
    expect(JSON.parse(init.body as string)).toEqual({
      platforms: ["discord", "linkedin"], caption: "Hello", options: { linkedin: { first_comment: "Docs" } }, scheduled_at: "2030-01-15T09:00:00.000Z",
    });
  });

  it("adds ?async=1", async () => {
    const m = mockFetch({ status: 201, body: { ...POST, status: "queued" } });
    await client(m).posts.create({ platforms: ["x"], caption: "hi" }, { async: true });
    expect(m.calls[0].url.searchParams.get("async")).toBe("1");
  });

  it("uploads paths, Blobs, Files and buffers as multipart with each file's MIME type", async () => {
    const video = join(dir, "Clip.MP4");
    await writeFile(video, Buffer.from("fake video"));
    const m = mockFetch({ status: 201, body: POST });
    await client(m).posts.create(
      { platforms: ["tiktok", "youtube"], caption: "New episode", title: "Ep 1", options: { youtube: { privacy_status: "unlisted", tags: ["a", "b"] } }, draft: false, require_approval: true },
      { files: [
        video,
        new FileCtor(["png"], "cover.png"),
        { data: Buffer.from("%PDF"), name: "deck.pdf" },
        { data: new Uint8Array([1, 2]), name: "raw.bin", type: "image/webp" },
        new Blob(["x"], { type: "image/gif" }),
      ] },
    );
    const { init } = m.calls[0];
    const form = init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined(); // fetch sets the boundary
    expect(form.getAll("platforms[]")).toEqual(["tiktok", "youtube"]);
    expect(form.get("caption")).toBe("New episode");
    expect(form.get("title")).toBe("Ep 1");
    expect(JSON.parse(form.get("options") as string)).toEqual({ youtube: { privacy_status: "unlisted", tags: ["a", "b"] } });
    expect(form.get("draft")).toBe("false");
    expect(form.get("require_approval")).toBe("true");
    const media = form.getAll("media[]") as File[];
    expect(media.map((f) => [f.name, f.type])).toEqual([
      ["Clip.MP4", "video/mp4"], ["cover.png", "image/png"], ["deck.pdf", "application/pdf"], ["raw.bin", "image/webp"], ["file", "image/gif"],
    ]);
    expect(await media[0].text()).toBe("fake video");
  });

  it("rejects a file without a name", async () => {
    const m = mockFetch({ status: 201, body: POST });
    // @ts-expect-error name is required
    await expect(client(m).posts.create({ platforms: ["x"] }, { files: [{ data: new Uint8Array([1]) }] })).rejects.toThrow(TypeError);
  });

  it("returns a HeldPost for 202 answers", async () => {
    const held = { approval_id: "apr_1", status: "pending_approval", message: "Waiting for approval before it goes out." };
    const m = mockFetch({ status: 202, body: held });
    const res = await client(m).posts.create({ platforms: ["x"], caption: "hi", require_approval: true });
    expect(isHeldPost(res)).toBe(true);
    expect(isHeldPost(POST)).toBe(false);
    if (isHeldPost(res)) expect(res.approval_id).toBe("apr_1");
  });

  it.each([
    [400, "unknown_platform", "Not a publishing platform: myspace"],
    [401, "unauthorized", "Send your API key as 'Authorization: Bearer <key>'."],
    [402, "plan_limit", "Monthly post limit reached."],
    [403, "blocked", "This key isn't allowed to publish."],
    [404, "profile_not_found", "No profile named 'nope'."],
    [413, "file_too_large", "Files are limited to 512 MB."],
  ])("throws FeedkeepingError for %i", async (status, code, message) => {
    const m = mockFetch({ status, body: { error: { code, message } } });
    const err = await client(m).posts.create({ platforms: ["x"], caption: "hi" }).catch((e) => e);
    expect(err).toBeInstanceOf(FeedkeepingError);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ status, code, message, name: "FeedkeepingError" });
    expect(err.body).toEqual({ error: { code, message } });
  });
});

describe("other endpoints", () => {
  it("posts.get encodes the id", async () => {
    const m = mockFetch({ body: POST });
    expect(await client(m).posts.get("post/1")).toEqual(POST);
    expect(m.calls[0].url.pathname).toBe("/api/v1/posts/post%2F1");
    expect(m.calls[0].init.method).toBe("GET");
  });

  it("posts.list passes status and limit and returns the array", async () => {
    const m = mockFetch({ body: { data: [POST] } });
    expect(await client(m).posts.list({ status: "scheduled", limit: 5 })).toEqual([POST]);
    expect(m.calls[0].url.search).toBe("?status=scheduled&limit=5");
    await client(m).posts.list();
    expect(m.calls[1].url.search).toBe("");
  });

  it("posts.cancel sends DELETE, and a 409 becomes a FeedkeepingError", async () => {
    const m = mockFetch(
      { body: { id: "post_1", status: "cancelled" } },
      { status: 409, body: { error: { code: "not_cancellable", message: "Only scheduled posts can be cancelled." } } },
    );
    const fk = client(m);
    expect(await fk.posts.cancel("post_1")).toEqual({ id: "post_1", status: "cancelled" });
    expect(m.calls[0].init.method).toBe("DELETE");
    await expect(fk.posts.cancel("post_1")).rejects.toMatchObject({ status: 409, code: "not_cancellable" });
  });

  it("profiles.list and profiles.create", async () => {
    const profile = { slug: "acme", name: "Acme", accounts: [{ platform: "discord", handle: "#news", sandbox: false }] };
    const m = mockFetch({ body: { data: [profile] } }, { status: 201, body: { slug: "new", name: "New", accounts: [] } });
    const fk = client(m);
    expect(await fk.profiles.list()).toEqual([profile]);
    expect(await fk.profiles.create({ slug: "new", name: "New" })).toEqual({ slug: "new", name: "New", accounts: [] });
    expect(m.calls[1].init.method).toBe("POST");
    expect(JSON.parse(m.calls[1].init.body as string)).toEqual({ slug: "new", name: "New" });
  });
});

describe("posts.waitFor", () => {
  it("polls until the post is no longer queued or publishing", async () => {
    const m = mockFetch({ body: { ...POST, status: "queued" } }, { body: { ...POST, status: "publishing" } }, { body: POST });
    const post = await client(m).posts.waitFor("post_1", { intervalMs: 1 });
    expect(post.status).toBe("published");
    expect(m.calls).toHaveLength(3);
  });

  it("gives up after timeoutMs", async () => {
    const m = mockFetch({ body: { ...POST, status: "publishing" } });
    await expect(client(m).posts.waitFor("post_1", { intervalMs: 5, timeoutMs: 20 })).rejects.toMatchObject({ code: "wait_timeout", status: 0 });
  });

  it("can be aborted", async () => {
    const m = mockFetch({ body: { ...POST, status: "queued" } });
    const ctrl = new AbortController();
    const p = client(m).posts.waitFor("post_1", { intervalMs: 10_000, signal: ctrl.signal });
    setTimeout(() => ctrl.abort(new Error("stop")), 10);
    await expect(p).rejects.toThrow("stop");
  });
});

describe("transport errors", () => {
  it("wraps network failures", async () => {
    const m = mockFetch(new TypeError("fetch failed"));
    await expect(client(m).posts.get("p")).rejects.toMatchObject({ status: 0, code: "connection_error" });
  });

  it("handles non-JSON error bodies", async () => {
    const m = mockFetch({ status: 502, raw: "<html>Bad gateway</html>" });
    const err = await client(m).posts.get("p").catch((e) => e);
    expect(err).toMatchObject({ status: 502, code: "http_error" });
    expect(err.body).toBe("<html>Bad gateway</html>");
  });

  it("times out", async () => {
    const slow = vi.fn((_u: unknown, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
    }));
    const fk = new Feedkeeping({ apiKey: "k", baseUrl: "https://api.test/api", fetch: slow as unknown as typeof fetch, timeoutMs: 20 });
    await expect(fk.posts.get("p")).rejects.toMatchObject({ status: 0, code: "timeout" });
  });
});
