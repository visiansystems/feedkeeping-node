# Feedkeeping for Node.js

The official Node.js and TypeScript client for the [Feedkeeping](https://feedkeeping.com) social media posting API: publish video, images and text to TikTok, Instagram, YouTube, LinkedIn, Facebook, X, Threads, Bluesky, Discord, Telegram, Slack, Mastodon and Dev.to with **one request**. Pinterest, Reddit, Google Business and Hashnode are coming soon.

- No runtime dependencies. Uses the `fetch`, `FormData` and `Blob` built into Node 18+.
- ESM and CommonJS, with types for every request and response, including each network's `options`.
- Uploads send each file's MIME type, so a video is treated as a video.

```bash
npm install feedkeeping
```

## Quick start

Create a key in the dashboard under **Agents and API**, then:

```bash
export FEEDKEEPING_KEY=fk_live_...
```

```ts
import { Feedkeeping } from "feedkeeping";

const fk = new Feedkeeping(); // reads FEEDKEEPING_KEY

const post = await fk.posts.create(
  { platforms: ["tiktok", "youtube", "instagram"], caption: "New episode is live" },
  { files: ["./episode-clip.mp4"] },
);

console.log(post);
```

Every network answers in the same shape, so you handle one response instead of seventeen:

```json
{
  "id": "post_3f9c…",
  "status": "partial",
  "platforms": ["tiktok", "youtube", "instagram"],
  "results": {
    "tiktok":    { "ok": true,  "status": "published", "url": "https://www.tiktok.com/@…", "error": null },
    "youtube":   { "ok": true,  "status": "published", "url": "https://youtube.com/shorts/…", "error": null },
    "instagram": { "ok": false, "status": "failed",    "url": null, "error": "…the network's own reason…" }
  }
}
```

CommonJS works too: `const { Feedkeeping } = require("feedkeeping");`

## The client

```ts
new Feedkeeping({
  apiKey?: string,      // default: process.env.FEEDKEEPING_KEY
  baseUrl?: string,     // default: process.env.FEEDKEEPING_API_URL, else https://feedkeeping.com/api
  timeoutMs?: number,   // per request, default 600000 (10 minutes, for big uploads); 0 turns it off
  fetch?: typeof fetch, // bring your own fetch (proxies, tests)
});
```

## Posts

### `posts.create(input, { files?, async?, signal? })`

Publish now, or later with `scheduled_at`. Text posts are sent as JSON; when you pass `files` the client sends `multipart/form-data`.

```ts
// Text to several networks, with a different first comment on LinkedIn
await fk.posts.create({
  platforms: ["linkedin", "x", "threads", "bluesky"],
  caption: "We shipped dark mode.",
  options: { linkedin: { first_comment: "Changelog: https://example.com/changelog" } },
});

// Schedule (a Date or an ISO 8601 string)
await fk.posts.create({ platforms: ["x"], caption: "Tomorrow at 9", scheduled_at: new Date("2030-01-15T09:00:00Z") });

// A carousel, under another brand
await fk.posts.create(
  { platforms: ["instagram", "linkedin"], caption: "Before and after", profile: "acme" },
  { files: ["./before.jpg", "./after.jpg"] },
);
```

| Field | |
|---|---|
| `platforms` | Required. `tiktok`, `instagram`, `youtube`, `linkedin`, `facebook`, `x`, `threads`, `pinterest`, `reddit`, `bluesky`, `google-business`, `discord`, `telegram`, `slack`, `mastodon`, `devto`, `hashnode`. Pinterest, Reddit, Google Business and Hashnode are coming soon: the ids are accepted, but those networks can't be connected yet. |
| `caption` | The text. Required unless media is attached. |
| `title` | For networks that use one (YouTube, Dev.to). Defaults to the caption. |
| `profile` | Brand slug, default `default`. |
| `scheduled_at` | `Date` or ISO 8601 string. Omit to publish now. |
| `options` | Per-network settings keyed by network, fully typed: `{ youtube: { privacy_status: "unlisted" } }`. Unknown fields are rejected by the API, so typos never pass silently. |
| `draft` / `require_approval` | Hold the post for a person to approve in the dashboard. |

**Files** can be local paths, `File`/`Blob` objects, or `{ data, name, type? }` where `data` is a Buffer, Uint8Array, ArrayBuffer or Blob. Up to 20 files, 512 MB each: one video, several images, or a document. The MIME type comes from `type`, the Blob's own type, or the file extension.

```ts
await fk.posts.create(
  { platforms: ["youtube"], title: "Launch", caption: "Our launch, in 30 seconds", options: { youtube: { privacy_status: "unlisted", tags: ["launch"] } } },
  { files: [{ data: await fetch(url).then((r) => r.arrayBuffer()), name: "launch.mp4" }] },
);
```

**Held posts.** With `draft`, `require_approval`, or a key that must ask first, the API answers `202` and `create` resolves to a `HeldPost` (`{ approval_id, status: "draft" | "pending_approval", message }`) instead of a `Post`. Tell them apart with `isHeldPost`:

```ts
import { isHeldPost } from "feedkeeping";

const res = await fk.posts.create({ platforms: ["x"], caption: "Check me first", require_approval: true });
if (isHeldPost(res)) console.log("Waiting for approval:", res.approval_id);
```

### Big uploads: `async` and `posts.waitFor(id)`

By default `create` waits until every network has answered. For large videos, return as soon as the upload is accepted and poll:

```ts
const queued = await fk.posts.create({ platforms: ["tiktok", "youtube"], caption: "Ep. 12" }, { files: ["./ep12.mp4"], async: true });
const post = await fk.posts.waitFor(queued.id); // polls every 3 s, gives up after 10 minutes
```

`waitFor(id, { intervalMs?, timeoutMs?, signal? })` resolves once the status is no longer `queued` or `publishing`. A scheduled post resolves at once with status `scheduled`.

### `posts.get(id)`

One post and each network's result.

### `posts.list({ status?, limit? })`

Recent posts, newest first, as an array. `status` is one of `queued`, `scheduled`, `publishing`, `published`, `partial`, `failed`, `cancelled`; `limit` is 1 to 200 (default 50).

```ts
const scheduled = await fk.posts.list({ status: "scheduled" });
```

### `posts.cancel(id)`

Cancel a scheduled post. Resolves to `{ id, status: "cancelled" }`. Only scheduled posts can be cancelled; anything else throws a `409` (`not_cancellable`). Published posts are not removed from the networks.

## Brands

### `profiles.list()`

Your brands and their connected accounts: `[{ slug, name, accounts: [{ platform, handle, sandbox }] }]`.

### `profiles.create({ slug, name? })`

Create a brand. `slug` is lowercase letters, digits, `-` and `_` (up to 48). Connect its social accounts afterwards in the dashboard.

## Errors

Every failed request throws a `FeedkeepingError` with the API's own code and message:

```ts
import { FeedkeepingError } from "feedkeeping";

try {
  await fk.posts.create({ platforms: ["x"], caption: "Hello" });
} catch (err) {
  if (err instanceof FeedkeepingError) {
    console.error(err.status, err.code, err.message); // e.g. 402 plan_limit "Monthly post limit reached…"
  } else throw err;
}
```

| `status` | When |
|---|---|
| `400` | Bad input: unknown platform, bad option, empty post, bad schedule |
| `401` | Missing or invalid API key |
| `402` | Plan limit reached, or the brand is paused |
| `403` | The key isn't allowed to do that |
| `404` | Unknown brand or post |
| `409` | Cancelling a post that isn't scheduled; creating a brand whose slug exists |
| `413` | A file is over 512 MB |
| `0` | No answer: `connection_error`, `timeout`, or `wait_timeout` from `waitFor` |

`err.body` holds the parsed response body.

## Types

Everything is exported: `Post`, `HeldPost`, `NetworkResult`, `Profile`, `CreatePostInput`, `NetworkOptions`, one interface per network (`YoutubeOptions`, `TiktokOptions`, `LinkedinOptions`, …), `Platform` and the `PLATFORMS` list. The per-network types are generated from the [OpenAPI spec](https://feedkeeping.com/openapi.json) (`npm run generate:options`).

## Use it from an AI agent

Feedkeeping is also a remote MCP server at `https://feedkeeping.com/mcp`. See [feedkeeping-examples](https://github.com/visiansystems/feedkeeping-examples) for Claude, ChatGPT, Cursor and VS Code setups.

## Development

```bash
npm install
npm test                 # unit tests, fetch is mocked
npm run build            # dist/: ESM, CommonJS and .d.ts

# Live tests post for real. Use a test brand.
FEEDKEEPING_KEY=fk_live_... FEEDKEEPING_API_URL=https://feedkeeping.com/api \
FEEDKEEPING_TEST_PLATFORM=discord FEEDKEEPING_TEST_VIDEO=./clip.mp4 npm run test:live
```

## Links

[Docs](https://feedkeeping.com/docs) · [OpenAPI 3.1 spec](https://feedkeeping.com/openapi.json) · [Pricing](https://feedkeeping.com/pricing) · [Python SDK](https://github.com/visiansystems/feedkeeping-python) · [Examples](https://github.com/visiansystems/feedkeeping-examples) · support@feedkeeping.com

MIT licensed. Feedkeeping is a hosted service by Visian Systems Ltd.
