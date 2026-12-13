import 'client.dart';

String _seg(String s) => Uri.encodeComponent(s);

typedef Json = Map<String, dynamic>;

abstract class _Resource {
  _Resource(this.c);
  final NexbitSend c;

  Future<Json> _json(
    String method,
    String path, {
    Map<String, Object?>? query,
    Object? body,
    bool idempotent = false,
    RequestOptions? options,
  }) async =>
      ((await c.request(method, path, query: query, body: body, idempotent: idempotent, options: options)) as Json?) ??
      <String, dynamic>{};
}

/// Sends and reads messages.
class Messages extends _Resource {
  Messages(super.c);

  /// Sends one message. An Idempotency-Key is added unless you give one, so retries never send twice.
  Future<Json> send(Json params, {RequestOptions? options}) =>
      _json('POST', '/v1/messages', body: params, idempotent: true, options: options);

  /// Sends up to 500 messages, all or nothing; each has its own template_data.
  Future<List<Json>> batch(List<Json> messages, {RequestOptions? options}) async {
    final res = await _json(
      'POST',
      '/v1/messages/batch',
      body: {'messages': messages},
      idempotent: true,
      options: options,
    );
    return (res['data'] as List<dynamic>? ?? const <dynamic>[]).cast<Json>();
  }

  Future<Json> get(String id, {RequestOptions? options}) => _json('GET', '/v1/messages/${_seg(id)}', options: options);

  /// One page. Filters: status, to, from, tag, since, until; limit, cursor.
  Future<Json> list({Map<String, Object?>? query, RequestOptions? options}) =>
      _json('GET', '/v1/messages', query: query, options: options);

  /// Every message across pages.
  Stream<Json> all({Map<String, Object?>? query, RequestOptions? options}) =>
      c.paginate('/v1/messages', query: query, options: options);

  Future<Json> events(String id, {Map<String, Object?>? query, RequestOptions? options}) =>
      _json('GET', '/v1/messages/${_seg(id)}/events', query: query, options: options);

  Future<Json> content(String id, {RequestOptions? options}) =>
      _json('GET', '/v1/messages/${_seg(id)}/content', options: options);

  /// Cancels a scheduled message.
  Future<Json> cancel(String id, {RequestOptions? options}) =>
      _json('POST', '/v1/messages/${_seg(id)}/cancel', options: options);
}

/// A resource with the usual create, list, get, update and delete.
class _Crud extends _Resource {
  _Crud(super.c, this.base);
  final String base;

  Future<Json> create(Json params, {RequestOptions? options}) =>
      _json('POST', base, body: params, idempotent: true, options: options);
  Future<Json> list({Map<String, Object?>? query, RequestOptions? options}) =>
      _json('GET', base, query: query, options: options);
  Stream<Json> all({Map<String, Object?>? query, RequestOptions? options}) =>
      c.paginate(base, query: query, options: options);
  Future<Json> get(String id, {RequestOptions? options}) => _json('GET', '$base/${_seg(id)}', options: options);
  Future<Json> update(String id, Json params, {RequestOptions? options}) =>
      _json('PATCH', '$base/${_seg(id)}', body: params, options: options);
  Future<Json> delete(String id, {RequestOptions? options}) => _json('DELETE', '$base/${_seg(id)}', options: options);
}

/// Sending domains.
class Domains extends _Crud {
  Domains(NexbitSend c) : super(c, '/v1/domains');

  /// Checks the DNS records now.
  Future<Json> verify(String id, {RequestOptions? options}) =>
      _json('POST', '/v1/domains/${_seg(id)}/verify', options: options);
}

/// Templates, by id (tpl_...) or alias.
class Templates extends _Crud {
  Templates(NexbitSend c) : super(c, '/v1/templates');

  Future<Json> createVersion(String idOrAlias, Json params, {RequestOptions? options}) =>
      _json('POST', '/v1/templates/${_seg(idOrAlias)}/versions', body: params, idempotent: true, options: options);

  /// Fills the template with [data] without sending anything.
  Future<Json> render(String idOrAlias, {Json? data, int? version, RequestOptions? options}) => _json(
    'POST',
    '/v1/templates/${_seg(idOrAlias)}/render',
    body: {'data': data ?? <String, dynamic>{}, 'version': ?version},
    options: options,
  );
}

/// Contacts of an audience.
class Contacts extends _Resource {
  Contacts(super.c);

  /// Adds or updates up to 1000 contacts by email.
  Future<Json> upsert(String audienceId, List<Json> contacts, {RequestOptions? options}) => _json(
    'POST',
    '/v1/audiences/${_seg(audienceId)}/contacts',
    body: {'contacts': contacts},
    idempotent: true,
    options: options,
  );
  Future<Json> list(String audienceId, {Map<String, Object?>? query, RequestOptions? options}) =>
      _json('GET', '/v1/audiences/${_seg(audienceId)}/contacts', query: query, options: options);
  Stream<Json> all(String audienceId, {Map<String, Object?>? query, RequestOptions? options}) =>
      c.paginate('/v1/audiences/${_seg(audienceId)}/contacts', query: query, options: options);
  Future<Json> update(String audienceId, String contact, Json params, {RequestOptions? options}) =>
      _json('PATCH', '/v1/audiences/${_seg(audienceId)}/contacts/${_seg(contact)}', body: params, options: options);
  Future<Json> delete(String audienceId, String contact, {RequestOptions? options}) =>
      _json('DELETE', '/v1/audiences/${_seg(audienceId)}/contacts/${_seg(contact)}', options: options);
}

/// Audiences, with their [contacts].
class Audiences extends _Crud {
  Audiences(NexbitSend c) : contacts = Contacts(c), super(c, '/v1/audiences');
  final Contacts contacts;
}

/// Broadcasts.
class Broadcasts extends _Crud {
  Broadcasts(NexbitSend c) : super(c, '/v1/broadcasts');

  /// Sends now, or at [scheduledAt] (RFC 3339).
  Future<Json> send(String id, {String? scheduledAt, RequestOptions? options}) => _json(
    'POST',
    '/v1/broadcasts/${_seg(id)}/send',
    body: {'scheduled_at': ?scheduledAt},
    idempotent: true,
    options: options,
  );
  Future<Json> cancel(String id, {RequestOptions? options}) =>
      _json('POST', '/v1/broadcasts/${_seg(id)}/cancel', options: options);
}

/// The suppression list.
class Suppressions extends _Resource {
  Suppressions(super.c);

  Future<Json> list({Map<String, Object?>? query, RequestOptions? options}) =>
      _json('GET', '/v1/suppressions', query: query, options: options);
  Stream<Json> all({Map<String, Object?>? query, RequestOptions? options}) =>
      c.paginate('/v1/suppressions', query: query, options: options);
  Future<Json> create(Json params, {RequestOptions? options}) =>
      _json('POST', '/v1/suppressions', body: params, idempotent: true, options: options);

  /// Complaints can't be removed, and a hard bounce only once per address in 30 days.
  Future<Json> delete(String address, {RequestOptions? options}) =>
      _json('DELETE', '/v1/suppressions/${_seg(address)}', options: options);
}

/// Webhook endpoints and their deliveries.
class Webhooks extends _Crud {
  Webhooks(NexbitSend c) : super(c, '/v1/webhooks');

  Future<Json> test(String id, {String? type, RequestOptions? options}) =>
      _json('POST', '/v1/webhooks/${_seg(id)}/test', body: {'type': ?type}, options: options);

  /// A new secret; the old one keeps working for 24 hours.
  Future<Json> rotateSecret(String id, {RequestOptions? options}) =>
      _json('POST', '/v1/webhooks/${_seg(id)}/rotate-secret', options: options);
  Future<Json> deliveries(String id, {Map<String, Object?>? query, RequestOptions? options}) =>
      _json('GET', '/v1/webhooks/${_seg(id)}/deliveries', query: query, options: options);
  Future<Json> retryDelivery(String id, String delivery, {RequestOptions? options}) =>
      _json('POST', '/v1/webhooks/${_seg(id)}/deliveries/${_seg(delivery)}/retry', options: options);
}

/// Inbound routes.
class InboundRoutes extends _Crud {
  InboundRoutes(NexbitSend c) : super(c, '/v1/inbound/routes');
}

/// Mail received on inbound routes.
class InboundMessages extends _Resource {
  InboundMessages(super.c);

  Future<Json> list({Map<String, Object?>? query, RequestOptions? options}) =>
      _json('GET', '/v1/inbound/messages', query: query, options: options);
  Stream<Json> all({Map<String, Object?>? query, RequestOptions? options}) =>
      c.paginate('/v1/inbound/messages', query: query, options: options);
  Future<Json> get(String id, {RequestOptions? options}) =>
      _json('GET', '/v1/inbound/messages/${_seg(id)}', options: options);

  /// The original message (RFC 5322).
  Future<String> raw(String id, {RequestOptions? options}) async =>
      (await c.request('GET', '/v1/inbound/messages/${_seg(id)}/raw', options: options, raw: true)) as String;
}

/// Inbound [routes] and [messages].
class Inbound {
  Inbound(NexbitSend c) : routes = InboundRoutes(c), messages = InboundMessages(c);
  final InboundRoutes routes;
  final InboundMessages messages;
}

/// Sending statistics.
class Stats extends _Resource {
  Stats(super.c);

  Future<Json> get({String? from, String? to, String? interval, String? groupBy, RequestOptions? options}) => _json(
    'GET',
    '/v1/stats',
    query: {'from': from, 'to': to, 'interval': interval, 'group_by': groupBy},
    options: options,
  );
}
