import type { NetworkOptions, Platform } from "./options.js";

/** Status of a post. New values may be added, so handle unknown ones. */
export type PostStatus = "queued" | "scheduled" | "publishing" | "published" | "partial" | "failed" | "cancelled" | (string & {});

/** Body of `POST /v1/posts`. */
export interface CreatePostInput {
  /** Networks to post to. At least one. */
  platforms: Platform[];
  /** Post text. Required unless media is attached. */
  caption?: string;
  /** Title for networks that use one (YouTube, Pinterest, Reddit, Dev.to). Defaults to the caption. */
  title?: string;
  /** Brand slug. Default `default`. */
  profile?: string;
  /** Publish at this time (ISO 8601 string or a Date). Omit to publish now. */
  scheduled_at?: string | Date;
  /** Per-network options, keyed by network id. Unknown fields are rejected by the API. */
  options?: NetworkOptions;
  /** Save as a draft for the owner instead of publishing. The API answers with a {@link HeldPost}. */
  draft?: boolean;
  /** Wait for the owner's approval before publishing. The API answers with a {@link HeldPost}. */
  require_approval?: boolean;
}

/** One network's answer. */
export interface NetworkResult {
  ok: boolean;
  /** e.g. `published`, `failed`, `pending`. */
  status: string;
  /** Live link on the network. */
  url: string | null;
  /** The network's own reason when it failed. */
  error: string | null;
}

/** A file attached to a post. */
export interface PostMedia {
  name: string;
  /** MIME type, e.g. `video/mp4`. */
  type: string;
  /** Size in bytes. */
  size: number;
}

/** A post and each network's result. */
export interface Post {
  id: string;
  status: PostStatus;
  /** Brand slug. */
  profile: string;
  title: string | null;
  caption: string;
  platforms: Platform[];
  media: PostMedia[];
  /** ISO 8601. */
  scheduled_at: string | null;
  /** ISO 8601. */
  created_at: string;
  /** ISO 8601. */
  published_at: string | null;
  /** One entry per network. */
  results: Partial<Record<Platform, NetworkResult>> & Record<string, NetworkResult>;
}

/** Answer (HTTP 202) when a post is saved as a draft or waits for approval. */
export interface HeldPost {
  approval_id: string;
  status: "draft" | "pending_approval";
  message: string;
}

/** What `posts.create` resolves to: a {@link Post}, or a {@link HeldPost} when it was held. */
export type CreatePostResult = Post | HeldPost;

/** Answer of `posts.cancel`. */
export interface CancelledPost {
  id: string;
  status: "cancelled";
}

/** A social account connected to a brand. */
export interface ProfileAccount {
  platform: Platform | (string & {});
  handle: string;
  sandbox: boolean;
}

/** A brand (profile) and its connected accounts. */
export interface Profile {
  slug: string;
  name: string;
  accounts: ProfileAccount[];
}

/** Body of `POST /v1/profiles`. */
export interface CreateProfileInput {
  /** Lowercase letters, digits, `-` and `_`, up to 48 characters. */
  slug: string;
  /** Display name. Defaults to the slug. */
  name?: string;
}

/** Query of `GET /v1/posts`. */
export interface ListPostsParams {
  status?: "queued" | "scheduled" | "publishing" | "published" | "partial" | "failed" | "cancelled";
  /** 1 to 200. Default 50. */
  limit?: number;
}

/**
 * A file to upload. One of:
 * - a local path (Node only),
 * - a `File` (its name is used) or a `Blob` (name `file` unless you wrap it),
 * - `{ data, name, type? }` where `data` is a Buffer, Uint8Array, ArrayBuffer or Blob.
 *
 * The MIME type is taken from `type`, then the Blob's own type, then the file name's extension.
 */
export type FileInput =
  | string
  | Blob
  | { data: Blob | Uint8Array | ArrayBuffer; name: string; type?: string };

export interface CreatePostOptions {
  /** Media to upload: one video, several images (a carousel) or a document. Up to 20 files, 512 MB each. */
  files?: FileInput[];
  /** Return as soon as the post is accepted (`?async=1`) instead of waiting for every network. Then use `posts.waitFor(id)`. */
  async?: boolean;
  /** Abort the request. */
  signal?: AbortSignal;
}

export interface WaitForOptions {
  /** Time between checks. Default 3000 ms. */
  intervalMs?: number;
  /** Give up after this long. Default 600000 ms (10 minutes). */
  timeoutMs?: number;
  /** Abort waiting. */
  signal?: AbortSignal;
}

export interface FeedkeepingOptions {
  /** API key (`fk_live_...`). Defaults to the `FEEDKEEPING_KEY` environment variable. */
  apiKey?: string;
  /** Default `FEEDKEEPING_API_URL` from the environment, else `https://feedkeeping.com/api`. */
  baseUrl?: string;
  /** Per-request timeout in ms. Default 600000 (10 minutes, enough for large uploads). 0 turns it off. */
  timeoutMs?: number;
  /** Custom fetch implementation. Default: the global `fetch`. */
  fetch?: typeof fetch;
}
