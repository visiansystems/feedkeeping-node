/**
 * Thrown for every failed request. `status` is the HTTP status, or 0 when no answer came back
 * (network error, timeout). `code` is the API's error code, e.g. `unknown_platform`, `unauthorized`,
 * `not_cancellable`, `plan_limit`.
 */
export class FeedkeepingError extends Error {
  readonly status: number;
  readonly code: string;
  /** The parsed response body, when there was one. */
  readonly body: unknown;

  constructor(status: number, code: string, message: string, options?: { body?: unknown; cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "FeedkeepingError";
    this.status = status;
    this.code = code;
    this.body = options?.body;
  }

  override toString(): string {
    return `FeedkeepingError: ${this.status} ${this.code}: ${this.message}`;
  }
}
