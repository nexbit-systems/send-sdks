import { Http, type ClientOptions } from "./http.js";
import { Audiences, Broadcasts, Domains, Inbound, Messages, StatsResource, Suppressions, Templates, Webhooks } from "./resources.js";
import { verifyWebhook } from "./webhooks.js";

export { NexbitConnectionError, NexbitSendError, WebhookVerificationError, type ErrorType } from "./errors.js";
export { DEFAULT_BASE_URL, VERSION, newIdempotencyKey, type ClientOptions, type FetchLike, type RequestOptions } from "./http.js";
export { PagePromise } from "./resources.js";
export { SIGNATURE_HEADER, verifyWebhook, type VerifyOptions } from "./webhooks.js";
export type * from "./types.js";

/**
 * The Nexbit Send client.
 *
 * ```ts
 * const send = new NexbitSend({ apiKey: process.env.NEXBIT_SEND_API_KEY });
 * await send.messages.send({ from: "Kolade <hello@kolade.example>", to: "ada@example.com", subject: "Hi", text: "Hello" });
 * ```
 */
export class NexbitSend {
  readonly messages: Messages;
  readonly domains: Domains;
  readonly templates: Templates;
  readonly audiences: Audiences;
  readonly broadcasts: Broadcasts;
  readonly suppressions: Suppressions;
  readonly webhooks: Webhooks & { verify: typeof verifyWebhook };
  readonly inbound: Inbound;
  readonly stats: StatsResource;
  /** @internal */
  readonly http: Http;

  constructor(opts: ClientOptions = {}) {
    this.http = new Http(opts);
    this.messages = new Messages(this.http);
    this.domains = new Domains(this.http);
    this.templates = new Templates(this.http);
    this.audiences = new Audiences(this.http);
    this.broadcasts = new Broadcasts(this.http);
    this.suppressions = new Suppressions(this.http);
    this.webhooks = Object.assign(new Webhooks(this.http), { verify: verifyWebhook });
    this.inbound = new Inbound(this.http);
    this.stats = new StatsResource(this.http);
  }
}

export default NexbitSend;
