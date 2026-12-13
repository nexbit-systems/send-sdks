import type { Http, RequestOptions } from "./http.js";
import type {
  Audience,
  Broadcast,
  BroadcastInput,
  Contact,
  ContactInput,
  Deleted,
  Domain,
  DomainSettings,
  InboundMessage,
  InboundRoute,
  InboundRouteCreate,
  ListParams,
  Message,
  MessageContent,
  MessageEvent,
  MessageListParams,
  MessageResult,
  Page,
  RenderedTemplate,
  SendParams,
  Stats,
  StatsParams,
  Suppression,
  Template,
  TemplateCreateParams,
  TemplateVersion,
  TemplateVersionParams,
  WebhookDelivery,
  WebhookEndpoint,
} from "./types.js";

type Q = Record<string, string | number | boolean | undefined | null>;

const seg = (s: string) => encodeURIComponent(s);

/**
 * A page of results that is also an async iterator over every item of every page:
 * `for await (const m of send.messages.list())` walks them all; `await send.messages.list()` is the first page.
 */
export class PagePromise<T> implements PromiseLike<Page<T>>, AsyncIterable<T> {
  constructor(private readonly fetchPage: (cursor?: string) => Promise<Page<T>>, private readonly first?: string) {}

  then<A = Page<T>, B = never>(onfulfilled?: ((v: Page<T>) => A | PromiseLike<A>) | null, onrejected?: ((e: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    return this.fetchPage(this.first).then(onfulfilled, onrejected);
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    let cursor = this.first;
    for (;;) {
      const page = await this.fetchPage(cursor);
      for (const item of page.data) yield item;
      if (!page.has_more || !page.next_cursor) return;
      cursor = page.next_cursor;
    }
  }

  /** Every item, at most `max` (default 10 000), across pages. */
  async toArray(max = 10_000): Promise<T[]> {
    const out: T[] = [];
    for await (const item of this) {
      out.push(item);
      if (out.length >= max) break;
    }
    return out;
  }
}

abstract class Resource {
  constructor(protected readonly http: Http) {}
  protected paginate<T>(path: string, params: Q = {}, opts?: RequestOptions): PagePromise<T> {
    const { cursor, ...rest } = params;
    return new PagePromise<T>((c) => this.http.request<Page<T>>("GET", path, { ...opts, query: { ...rest, cursor: c } }), cursor === undefined || cursor === null ? undefined : String(cursor));
  }
}

export class Messages extends Resource {
  /** Sends one message (202). An Idempotency-Key is added unless you give one, so retries never send twice. */
  send(params: SendParams, opts?: RequestOptions): Promise<MessageResult> {
    return this.http.request("POST", "/v1/messages", { ...opts, body: params, idempotent: true });
  }
  /** Sends up to 500 messages, all or nothing. Each message has its own template_data. */
  async batch(messages: SendParams[], opts?: RequestOptions): Promise<MessageResult[]> {
    const res = await this.http.request<{ data: MessageResult[] }>("POST", "/v1/messages/batch", { ...opts, body: { messages }, idempotent: true });
    return res.data;
  }
  get(id: string, opts?: RequestOptions): Promise<Message> {
    return this.http.request("GET", `/v1/messages/${seg(id)}`, opts);
  }
  list(params: MessageListParams = {}, opts?: RequestOptions): PagePromise<Message> {
    return this.paginate("/v1/messages", { ...params }, opts);
  }
  events(id: string, params: ListParams = {}, opts?: RequestOptions): PagePromise<MessageEvent> {
    return this.paginate(`/v1/messages/${seg(id)}/events`, { ...params }, opts);
  }
  content(id: string, opts?: RequestOptions): Promise<MessageContent> {
    return this.http.request("GET", `/v1/messages/${seg(id)}/content`, opts);
  }
  /** Cancels a scheduled message. */
  cancel(id: string, opts?: RequestOptions): Promise<Message> {
    return this.http.request("POST", `/v1/messages/${seg(id)}/cancel`, opts);
  }
}

export class Domains extends Resource {
  create(params: { name: string } & DomainSettings, opts?: RequestOptions): Promise<Domain> {
    return this.http.request("POST", "/v1/domains", { ...opts, body: params, idempotent: true });
  }
  list(params: ListParams = {}, opts?: RequestOptions): PagePromise<Domain> {
    return this.paginate("/v1/domains", { ...params }, opts);
  }
  get(id: string, opts?: RequestOptions): Promise<Domain> {
    return this.http.request("GET", `/v1/domains/${seg(id)}`, opts);
  }
  update(id: string, params: DomainSettings, opts?: RequestOptions): Promise<Domain> {
    return this.http.request("PATCH", `/v1/domains/${seg(id)}`, { ...opts, body: params });
  }
  delete(id: string, opts?: RequestOptions): Promise<Deleted> {
    return this.http.request("DELETE", `/v1/domains/${seg(id)}`, opts);
  }
  /** Checks the DNS records now. */
  verify(id: string, opts?: RequestOptions): Promise<Domain> {
    return this.http.request("POST", `/v1/domains/${seg(id)}/verify`, opts);
  }
}

export class Templates extends Resource {
  create(params: TemplateCreateParams, opts?: RequestOptions): Promise<Template> {
    return this.http.request("POST", "/v1/templates", { ...opts, body: params, idempotent: true });
  }
  list(params: ListParams = {}, opts?: RequestOptions): PagePromise<Template> {
    return this.paginate("/v1/templates", { ...params }, opts);
  }
  /** By id (tpl_...) or alias. */
  get(idOrAlias: string, opts?: RequestOptions): Promise<Template> {
    return this.http.request("GET", `/v1/templates/${seg(idOrAlias)}`, opts);
  }
  update(idOrAlias: string, params: { name?: string; description?: string; active_version?: number; [k: string]: unknown }, opts?: RequestOptions): Promise<Template> {
    return this.http.request("PATCH", `/v1/templates/${seg(idOrAlias)}`, { ...opts, body: params });
  }
  delete(idOrAlias: string, opts?: RequestOptions): Promise<Deleted> {
    return this.http.request("DELETE", `/v1/templates/${seg(idOrAlias)}`, opts);
  }
  createVersion(idOrAlias: string, params: TemplateVersionParams, opts?: RequestOptions): Promise<TemplateVersion> {
    return this.http.request("POST", `/v1/templates/${seg(idOrAlias)}/versions`, { ...opts, body: params, idempotent: true });
  }
  listVersions(idOrAlias: string, params: ListParams = {}, opts?: RequestOptions): PagePromise<TemplateVersion> {
    return this.paginate(`/v1/templates/${seg(idOrAlias)}/versions`, { ...params }, opts);
  }
  /** Renders the template with your data without sending anything. */
  render(idOrAlias: string, params: { data?: Record<string, unknown>; version?: number } = {}, opts?: RequestOptions): Promise<RenderedTemplate> {
    return this.http.request("POST", `/v1/templates/${seg(idOrAlias)}/render`, { ...opts, body: params });
  }
}

export class Contacts extends Resource {
  /** Adds or updates contacts by email: one, or up to 1000 at once. */
  upsert(audienceId: string, contacts: ContactInput | ContactInput[], opts?: RequestOptions): Promise<unknown> {
    const body = Array.isArray(contacts) ? { contacts } : contacts;
    return this.http.request("POST", `/v1/audiences/${seg(audienceId)}/contacts`, { ...opts, body, idempotent: true });
  }
  list(audienceId: string, params: ListParams & { status?: string; email?: string } = {}, opts?: RequestOptions): PagePromise<Contact> {
    return this.paginate(`/v1/audiences/${seg(audienceId)}/contacts`, { ...params }, opts);
  }
  get(audienceId: string, contact: string, opts?: RequestOptions): Promise<Contact> {
    return this.http.request("GET", `/v1/audiences/${seg(audienceId)}/contacts/${seg(contact)}`, opts);
  }
  update(audienceId: string, contact: string, params: Partial<ContactInput>, opts?: RequestOptions): Promise<Contact> {
    return this.http.request("PATCH", `/v1/audiences/${seg(audienceId)}/contacts/${seg(contact)}`, { ...opts, body: params });
  }
  delete(audienceId: string, contact: string, opts?: RequestOptions): Promise<Deleted> {
    return this.http.request("DELETE", `/v1/audiences/${seg(audienceId)}/contacts/${seg(contact)}`, opts);
  }
}

export class Audiences extends Resource {
  readonly contacts: Contacts;
  constructor(http: Http) {
    super(http);
    this.contacts = new Contacts(http);
  }
  create(params: { name: string; description?: string }, opts?: RequestOptions): Promise<Audience> {
    return this.http.request("POST", "/v1/audiences", { ...opts, body: params, idempotent: true });
  }
  list(params: ListParams = {}, opts?: RequestOptions): PagePromise<Audience> {
    return this.paginate("/v1/audiences", { ...params }, opts);
  }
  get(id: string, opts?: RequestOptions): Promise<Audience> {
    return this.http.request("GET", `/v1/audiences/${seg(id)}`, opts);
  }
  update(id: string, params: { name?: string; description?: string }, opts?: RequestOptions): Promise<Audience> {
    return this.http.request("PATCH", `/v1/audiences/${seg(id)}`, { ...opts, body: params });
  }
  delete(id: string, opts?: RequestOptions): Promise<Deleted> {
    return this.http.request("DELETE", `/v1/audiences/${seg(id)}`, opts);
  }
}

export class Broadcasts extends Resource {
  create(params: BroadcastInput, opts?: RequestOptions): Promise<Broadcast> {
    return this.http.request("POST", "/v1/broadcasts", { ...opts, body: params, idempotent: true });
  }
  list(params: ListParams = {}, opts?: RequestOptions): PagePromise<Broadcast> {
    return this.paginate("/v1/broadcasts", { ...params }, opts);
  }
  get(id: string, opts?: RequestOptions): Promise<Broadcast> {
    return this.http.request("GET", `/v1/broadcasts/${seg(id)}`, opts);
  }
  update(id: string, params: Partial<BroadcastInput>, opts?: RequestOptions): Promise<Broadcast> {
    return this.http.request("PATCH", `/v1/broadcasts/${seg(id)}`, { ...opts, body: params });
  }
  delete(id: string, opts?: RequestOptions): Promise<Deleted> {
    return this.http.request("DELETE", `/v1/broadcasts/${seg(id)}`, opts);
  }
  /** Sends now, or at `scheduled_at`. */
  send(id: string, params: { scheduled_at?: string } = {}, opts?: RequestOptions): Promise<Broadcast> {
    return this.http.request("POST", `/v1/broadcasts/${seg(id)}/send`, { ...opts, body: params, idempotent: true });
  }
  cancel(id: string, opts?: RequestOptions): Promise<Broadcast> {
    return this.http.request("POST", `/v1/broadcasts/${seg(id)}/cancel`, opts);
  }
}

export class Suppressions extends Resource {
  list(params: ListParams & { reason?: string; address?: string } = {}, opts?: RequestOptions): PagePromise<Suppression> {
    return this.paginate("/v1/suppressions", { ...params }, opts);
  }
  create(params: { address?: string; addresses?: string[]; stream?: "all" | "transactional" | "broadcast"; reason?: "hard_bounce" | "complaint" | "unsubscribe" | "manual"; details?: string }, opts?: RequestOptions): Promise<Suppression> {
    return this.http.request("POST", "/v1/suppressions", { ...opts, body: params, idempotent: true });
  }
  /** Complaints can't be removed, and a hard bounce only once per address in 30 days. */
  delete(address: string, opts?: RequestOptions): Promise<Deleted> {
    return this.http.request("DELETE", `/v1/suppressions/${seg(address)}`, opts);
  }
}

export class Webhooks extends Resource {
  create(params: { url: string; events?: string[]; description?: string }, opts?: RequestOptions): Promise<WebhookEndpoint> {
    return this.http.request("POST", "/v1/webhooks", { ...opts, body: params, idempotent: true });
  }
  list(params: ListParams = {}, opts?: RequestOptions): PagePromise<WebhookEndpoint> {
    return this.paginate("/v1/webhooks", { ...params }, opts);
  }
  get(id: string, opts?: RequestOptions): Promise<WebhookEndpoint> {
    return this.http.request("GET", `/v1/webhooks/${seg(id)}`, opts);
  }
  update(id: string, params: { url?: string; events?: string[]; description?: string; enabled?: boolean }, opts?: RequestOptions): Promise<WebhookEndpoint> {
    return this.http.request("PATCH", `/v1/webhooks/${seg(id)}`, { ...opts, body: params });
  }
  delete(id: string, opts?: RequestOptions): Promise<Deleted> {
    return this.http.request("DELETE", `/v1/webhooks/${seg(id)}`, opts);
  }
  /** Sends a test event to the endpoint. */
  test(id: string, params: { type?: string } = {}, opts?: RequestOptions): Promise<WebhookDelivery> {
    return this.http.request("POST", `/v1/webhooks/${seg(id)}/test`, { ...opts, body: params });
  }
  /** A new secret; the old one keeps working for 24 hours. */
  rotateSecret(id: string, opts?: RequestOptions): Promise<WebhookEndpoint> {
    return this.http.request("POST", `/v1/webhooks/${seg(id)}/rotate-secret`, opts);
  }
  deliveries(id: string, params: ListParams & { status?: string } = {}, opts?: RequestOptions): PagePromise<WebhookDelivery> {
    return this.paginate(`/v1/webhooks/${seg(id)}/deliveries`, { ...params }, opts);
  }
  retryDelivery(id: string, delivery: string, opts?: RequestOptions): Promise<WebhookDelivery> {
    return this.http.request("POST", `/v1/webhooks/${seg(id)}/deliveries/${seg(delivery)}/retry`, opts);
  }
}

export class InboundRoutes extends Resource {
  create(params: InboundRouteCreate, opts?: RequestOptions): Promise<InboundRoute> {
    return this.http.request("POST", "/v1/inbound/routes", { ...opts, body: params, idempotent: true });
  }
  list(params: ListParams = {}, opts?: RequestOptions): PagePromise<InboundRoute> {
    return this.paginate("/v1/inbound/routes", { ...params }, opts);
  }
  get(id: string, opts?: RequestOptions): Promise<InboundRoute> {
    return this.http.request("GET", `/v1/inbound/routes/${seg(id)}`, opts);
  }
  update(id: string, params: Partial<InboundRouteCreate>, opts?: RequestOptions): Promise<InboundRoute> {
    return this.http.request("PATCH", `/v1/inbound/routes/${seg(id)}`, { ...opts, body: params });
  }
  delete(id: string, opts?: RequestOptions): Promise<Deleted> {
    return this.http.request("DELETE", `/v1/inbound/routes/${seg(id)}`, opts);
  }
}

export class InboundMessages extends Resource {
  list(params: ListParams & { route_id?: string } = {}, opts?: RequestOptions): PagePromise<InboundMessage> {
    return this.paginate("/v1/inbound/messages", { ...params }, opts);
  }
  get(id: string, opts?: RequestOptions): Promise<InboundMessage> {
    return this.http.request("GET", `/v1/inbound/messages/${seg(id)}`, opts);
  }
  /** The original message as RFC 5322 text. */
  raw(id: string, opts?: RequestOptions): Promise<string> {
    return this.http.request("GET", `/v1/inbound/messages/${seg(id)}/raw`, { ...opts, raw: true });
  }
}

export class Inbound {
  readonly routes: InboundRoutes;
  readonly messages: InboundMessages;
  constructor(http: Http) {
    this.routes = new InboundRoutes(http);
    this.messages = new InboundMessages(http);
  }
}

export class StatsResource extends Resource {
  get(params: StatsParams = {}, opts?: RequestOptions): Promise<Stats> {
    return this.http.request("GET", "/v1/stats", { ...opts, query: { ...params } });
  }
}
