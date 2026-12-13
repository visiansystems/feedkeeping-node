// Live tests against a real Feedkeeping API. They publish real posts, so point them at a test account:
//   FEEDKEEPING_KEY=fk_live_... FEEDKEEPING_API_URL=http://localhost:3456/api npm run test:live
// Optional: FEEDKEEPING_TEST_PLATFORM (default discord; the brand needs that account connected),
//           FEEDKEEPING_TEST_VIDEO (path to a small .mp4; the upload test is skipped without it).
import { describe, expect, it } from "vitest";
import { Feedkeeping, FeedkeepingError, isHeldPost, type Platform, type Post } from "../src/index.js";

const ready = Boolean(process.env.FEEDKEEPING_KEY && process.env.FEEDKEEPING_API_URL);
const platform = (process.env.FEEDKEEPING_TEST_PLATFORM ?? "discord") as Platform;
const video = process.env.FEEDKEEPING_TEST_VIDEO;
const stamp = new Date().toISOString();

describe.skipIf(!ready)(`live: ${process.env.FEEDKEEPING_API_URL}`, () => {
  const fk = ready ? new Feedkeeping() : (undefined as unknown as Feedkeeping);

  it("publishes a text post", async () => {
    const res = await fk.posts.create({ platforms: [platform], caption: `SDK live test (node) ${stamp}` });
    expect(isHeldPost(res)).toBe(false);
    const post = res as Post;
    expect(post.status).toBe("published");
    expect(post.results[platform]).toMatchObject({ ok: true, status: "published" });
    expect((await fk.posts.get(post.id)).id).toBe(post.id);
  });

  it.skipIf(!video)("uploads a video and keeps its MIME type", async () => {
    const res = (await fk.posts.create({ platforms: [platform], caption: `SDK live video (node) ${stamp}` }, { files: [video!], async: true })) as Post;
    expect(res.media).toHaveLength(1);
    expect(res.media[0].type).toBe("video/mp4");
    const done = await fk.posts.waitFor(res.id, { intervalMs: 500, timeoutMs: 60_000 });
    expect(done.status).toBe("published");
    expect(done.media[0].type).toBe("video/mp4");
  });

  it("schedules, lists, cancels, and refuses a second cancel with 409", async () => {
    const at = new Date(Date.now() + 7 * 86_400_000);
    const post = (await fk.posts.create({ platforms: [platform], caption: `SDK live scheduled (node) ${stamp}`, scheduled_at: at })) as Post;
    expect(post.status).toBe("scheduled");
    expect(post.scheduled_at).toBe(at.toISOString());
    const scheduled = await fk.posts.list({ status: "scheduled", limit: 200 });
    expect(scheduled.map((p) => p.id)).toContain(post.id);
    expect(await fk.posts.cancel(post.id)).toEqual({ id: post.id, status: "cancelled" });
    expect((await fk.posts.get(post.id)).status).toBe("cancelled");
    const err = await fk.posts.cancel(post.id).catch((e) => e);
    expect(err).toBeInstanceOf(FeedkeepingError);
    expect(err).toMatchObject({ status: 409, code: "not_cancellable" });
  });

  it("holds a post for approval (202)", async () => {
    const res = await fk.posts.create({ platforms: [platform], caption: `SDK live approval (node) ${stamp}`, require_approval: true });
    expect(isHeldPost(res)).toBe(true);
    expect(res).toMatchObject({ status: "pending_approval" });
  });

  it("rejects an unknown platform (400)", async () => {
    const err = await fk.posts.create({ platforms: ["myspace" as Platform], caption: "nope" }).catch((e) => e);
    expect(err).toBeInstanceOf(FeedkeepingError);
    expect(err).toMatchObject({ status: 400, code: "unknown_platform" });
  });

  it("rejects a bad key (401)", async () => {
    const bad = new Feedkeeping({ apiKey: "fk_live_not_a_real_key" });
    const err = await bad.profiles.list().catch((e) => e);
    expect(err).toBeInstanceOf(FeedkeepingError);
    expect(err).toMatchObject({ status: 401, code: "unauthorized" });
  });

  it("lists and creates profiles", async () => {
    const slug = `sdk-node-${Date.now().toString(36)}`;
    const created = await fk.profiles.create({ slug, name: "SDK node test" });
    expect(created).toEqual({ slug, name: "SDK node test", accounts: [] });
    const profiles = await fk.profiles.list();
    expect(profiles.map((p) => p.slug)).toEqual(expect.arrayContaining(["default", slug]));
    const dup = await fk.profiles.create({ slug }).catch((e) => e);
    expect(dup).toMatchObject({ status: 409, code: "exists" });
  });
});
