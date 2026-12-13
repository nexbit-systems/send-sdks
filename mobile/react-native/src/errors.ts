/** An error from Nexbit Send, or from reaching it. `status` is 0 when no answer arrived. */
export class NexbitSendError extends Error {
  override readonly name = "NexbitSendError";
  /** Stable machine-readable code, for example `client_token_exhausted`, `missing_field` or `network_error`. */
  readonly code: string;
  readonly status: number;
  readonly param: string | undefined;
  readonly requestId: string | undefined;
  /** Seconds the server asked to wait (`Retry-After`), when it said. */
  readonly retryAfter: number | undefined;

  constructor(init: { message: string; code: string; status: number; param?: string; requestId?: string; retryAfter?: number; cause?: unknown }) {
    super(init.message);
    this.code = init.code;
    this.status = init.status;
    this.param = init.param;
    this.requestId = init.requestId;
    this.retryAfter = init.retryAfter;
    if (init.cause !== undefined) (this as { cause?: unknown }).cause = init.cause;
  }

  /** The client token expired, was revoked or is unknown: ask your server for a new one. */
  get isClientTokenInvalid(): boolean {
    return this.code === "client_token_expired" || this.code === "client_token_revoked" || this.code === "invalid_client_token";
  }
}
