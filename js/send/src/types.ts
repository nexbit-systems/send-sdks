// Shapes of the Send API (send/api/openapi.yaml). Responses are typed with the
// fields the API documents; new fields the API adds later are kept at run time.

export type Addresses = string | string[];

export interface Attachment {
  filename: string;
  /** Base64 content. */
  content: string;
  content_type?: string;
  /** Set to reference the file inline as cid:<content_id>. */
  content_id?: string | null;
}

export interface SendParams {
  from: string;
  to: Addresses;
  cc?: Addresses;
  bcc?: Addresses;
  reply_to?: Addresses;
  subject?: string;
  html?: string;
  text?: string;
  /** Template id (tpl_...) or alias. */
  template_id?: string;
  template_version?: number;
  template_data?: Record<string, unknown>;
  /** Per-recipient variables keyed by address; sends one message per "to" address. */
  recipient_variables?: Record<string, Record<string, unknown>>;
  headers?: Record<string, string>;
  attachments?: Attachment[];
  tags?: Record<string, string>;
  metadata?: Record<string, string>;
  stream?: "transactional" | "broadcast";
  ip_pool?: string;
  track_opens?: boolean;
  track_clicks?: boolean;
  unsubscribe?: boolean;
  /** RFC 3339 time, at most 30 days ahead. */
  scheduled_at?: string;
  /** Validate and simulate without delivering, even with a live key. */
  test_mode?: boolean;
}

export type RecipientStatus = "queued" | "scheduled" | "sent" | "delivered" | "deferred" | "bounced" | "failed" | "complained" | "suppressed" | "cancelled";

export interface MessageResult {
  id: string;
  object: "message";
  status: string;
  mode?: "live" | "test";
  scheduled_at?: string;
  recipients: { id: string; address: string; status: RecipientStatus }[];
}

export interface Recipient {
  id: string;
  address: string;
  kind?: "to" | "cc" | "bcc";
  status: RecipientStatus;
  smtp_code?: number | null;
  smtp_response?: string | null;
  bounce_class?: string | null;
  delivered_at?: string | null;
  opened_at?: string | null;
  open_count?: number;
  clicked_at?: string | null;
  click_count?: number;
  unsubscribed_at?: string | null;
}

export interface Message {
  id: string;
  object: "message";
  status: string;
  mode?: string;
  stream?: string;
  from: string;
  subject: string;
  to: string[];
  cc?: string[];
  reply_to?: string[];
  tags?: Record<string, string>;
  metadata?: Record<string, string>;
  template_id?: string | null;
  scheduled_at?: string | null;
  created_at: string;
  updated_at?: string;
  recipients?: Recipient[];
}

export interface MessageEvent {
  id: string;
  object: "event";
  type: string;
  message_id: string;
  recipient_id?: string | null;
  recipient?: string | null;
  data?: Record<string, unknown>;
  occurred_at?: string;
  created_at: string;
}

export interface MessageContent {
  object?: string;
  subject?: string;
  html?: string | null;
  text?: string | null;
}

export interface Page<T> {
  object?: "list";
  data: T[];
  has_more: boolean;
  next_cursor?: string;
}

export interface ListParams {
  /** 1 to 100 (default 25). */
  limit?: number;
  cursor?: string;
}

export interface MessageListParams extends ListParams {
  status?: string;
  to?: string;
  from?: string;
  tag?: string;
  since?: string;
  until?: string;
}

export interface Deleted {
  id: string;
  object: string;
  deleted: true;
}

export interface DnsRecord {
  type: string;
  name: string;
  value: string;
  status?: string;
  [k: string]: unknown;
}

export interface Domain {
  id: string;
  object: "domain";
  name: string;
  status: string;
  records?: DnsRecord[];
  return_path_domain?: string;
  tracking_domain?: string | null;
  track_opens?: boolean;
  track_clicks?: boolean;
  verified_at?: string | null;
  created_at: string;
  [k: string]: unknown;
}

export interface DomainSettings {
  return_path_subdomain?: string;
  tracking_subdomain?: string;
  inbound_subdomain?: string;
  track_opens?: boolean;
  track_clicks?: boolean;
}

export interface TemplateVersion {
  id: string;
  object: "template_version";
  version: number;
  subject: string;
  html: string;
  text?: string;
  variables?: string[];
  design?: Record<string, unknown> | null;
  active?: boolean;
  created_at: string;
}

export interface Template {
  id: string;
  object: "template";
  name: string;
  alias?: string | null;
  description?: string | null;
  active_version?: TemplateVersion | null;
  created_at: string;
  updated_at?: string;
  [k: string]: unknown;
}

export interface TemplateCreateParams {
  name: string;
  alias?: string;
  description?: string;
  subject: string;
  html: string;
  text?: string;
  design?: Record<string, unknown>;
  [k: string]: unknown;
}

export interface TemplateVersionParams {
  subject: string;
  html: string;
  text?: string;
  design?: Record<string, unknown>;
  [k: string]: unknown;
}

export interface RenderedTemplate {
  object?: string;
  subject: string;
  html: string;
  text?: string;
  missing_variables?: string[];
}

export interface Audience {
  id: string;
  object: "audience";
  name: string;
  description?: string | null;
  contacts?: number;
  subscribed?: number;
  unsubscribed?: number;
  created_at: string;
  [k: string]: unknown;
}

export interface ContactInput {
  email: string;
  first_name?: string;
  last_name?: string;
  data?: Record<string, unknown>;
  status?: "subscribed" | "unsubscribed";
}

export interface Contact extends ContactInput {
  id: string;
  object: "contact";
  audience_id: string;
  unsubscribed_at?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface BroadcastInput {
  name: string;
  audience_id: string;
  from: string;
  reply_to?: string;
  subject?: string;
  html?: string;
  text?: string;
  template_id?: string;
  tags?: Record<string, string>;
  [k: string]: unknown;
}

export interface Broadcast extends BroadcastInput {
  id: string;
  object: "broadcast";
  status: string;
  scheduled_at?: string | null;
  total?: number;
  sent?: number;
  created_at: string;
}

export interface Suppression {
  id: string;
  object: "suppression";
  address: string;
  stream?: string;
  reason: string;
  created_at: string;
  expires_at?: string | null;
  [k: string]: unknown;
}

export interface WebhookEndpoint {
  id: string;
  object: "webhook";
  url: string;
  description?: string | null;
  events: string[];
  enabled: boolean;
  /** Only in the answer to create and rotate-secret. */
  secret?: string;
  created_at: string;
  [k: string]: unknown;
}

export interface WebhookDelivery {
  id: string;
  object: "webhook_delivery";
  event_id: string;
  event_type: string;
  status: string;
  attempts: number;
  created_at: string;
  [k: string]: unknown;
}

export interface InboundRoute {
  id: string;
  object: "inbound_route";
  description: string | null;
  recipient: string;
  filters?: Record<string, unknown>;
  actions: Record<string, unknown>[];
  priority: number;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  [k: string]: unknown;
}

export interface InboundRouteCreate {
  recipient: string;
  actions: Record<string, unknown>[];
  description?: string;
  filters?: Record<string, unknown>;
  priority?: number;
  enabled?: boolean;
}

export interface InboundMessage {
  id: string;
  object: "inbound_message";
  route_id?: string | null;
  mail_from?: string;
  rcpt_to?: string[];
  from?: string;
  subject?: string;
  received_at?: string;
  parsed?: Record<string, unknown>;
  [k: string]: unknown;
}

export interface StatsParams {
  from?: string;
  to?: string;
  interval?: "hour" | "day";
  group_by?: "tag" | "domain" | "stream" | "provider";
}

export interface Stats {
  object: "stats";
  interval: string;
  from: string;
  to: string;
  totals: Record<string, number>;
  rates?: Record<string, number>;
  data: { time: string; metrics: Record<string, number> }[];
  [k: string]: unknown;
}

/** A webhook event as delivered to your endpoint (CONTRACTS 11.6). */
export interface WebhookEvent<D = Record<string, unknown>> {
  id: string;
  type: string;
  created_at: string;
  data: D;
}
