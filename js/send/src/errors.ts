/** The error types of the Send API (error envelope, CONTRACTS 11.2). */
export type ErrorType =
  | "invalid_request"
  | "authentication"
  | "permission"
  | "not_found"
  | "conflict"
  | "idempotency"
  | "rate_limited"
  | "storage"
  | "internal"
  | "unavailable"
  | (string & {});

/** Any error answered by the Send API. `code` is stable and machine-readable; `message` is safe to show people. */
export class NexbitSendError extends Error {
  readonly status: number;
  readonly type: ErrorType;
  readonly code: string;
  readonly param: string | undefined;
  readonly requestId: string | undefined;
  /** Seconds to wait before retrying, from Retry-After (429 and some 503). */
  readonly retryAfter: number | undefined;

  constructor(init: { status: number; type: ErrorType; code: string; message: string; param?: string | undefined; requestId?: string | undefined; retryAfter?: number | undefined }) {
    super(init.message);
    this.name = "NexbitSendError";
    this.status = init.status;
    this.type = init.type;
    this.code = init.code;
    this.param = init.param;
    this.requestId = init.requestId;
    this.retryAfter = init.retryAfter;
  }
}

/** The request never got an answer: network failure or timeout. */
export class NexbitConnectionError extends Error {
  readonly timedOut: boolean;
  constructor(message: string, options: { cause?: unknown; timedOut?: boolean } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "NexbitConnectionError";
    this.timedOut = options.timedOut ?? false;
  }
}

/** A webhook delivery whose Nexbit-Signature header does not check out. */
export class WebhookVerificationError extends Error {
  readonly reason: "malformed" | "expired" | "no_match";
  constructor(reason: "malformed" | "expired" | "no_match", message: string) {
    super(message);
    this.name = "WebhookVerificationError";
    this.reason = reason;
  }
}
