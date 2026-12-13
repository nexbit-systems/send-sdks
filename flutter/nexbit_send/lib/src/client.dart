import 'dart:async';
import 'dart:convert';
import 'dart:io' show HttpDate, HttpException, Platform;
import 'dart:math';

import 'package:http/http.dart' as http;

import 'errors.dart';
import 'resources.dart';

const String version = '0.1.0';
const String defaultBaseUrl = 'https://api.send.getnexbit.com';

/// Per-request options.
class RequestOptions {
  const RequestOptions({this.idempotencyKey, this.account});

  /// Idempotency-Key for a POST. Sends get one automatically when you leave it out.
  final String? idempotencyKey;

  /// Act on a sub-account (acc_...) with a parent key that has full_access.
  final String? account;
}

/// The Nexbit Send client.
class NexbitSend {
  NexbitSend({
    String? apiKey,
    String? baseUrl,
    this.timeout = const Duration(seconds: 30),
    int maxRetries = 2,
    this.account,
    http.Client? httpClient,
  }) : _apiKey = apiKey ?? _env('NEXBIT_SEND_API_KEY') ?? '',
       baseUrl = (baseUrl ?? _env('NEXBIT_SEND_API_URL') ?? defaultBaseUrl).replaceAll(RegExp(r'/+$'), ''),
       maxRetries = max(0, maxRetries),
       _http = httpClient ?? http.Client(),
       _ownsHttp = httpClient == null {
    if (_apiKey.isEmpty) {
      throw ArgumentError('Nexbit Send: an API key is required (apiKey or NEXBIT_SEND_API_KEY).');
    }
    messages = Messages(this);
    domains = Domains(this);
    templates = Templates(this);
    audiences = Audiences(this);
    broadcasts = Broadcasts(this);
    suppressions = Suppressions(this);
    webhooks = Webhooks(this);
    inbound = Inbound(this);
    stats = Stats(this);
  }

  final String _apiKey;
  final String baseUrl;
  final Duration timeout;
  final int maxRetries;
  final String? account;
  final http.Client _http;
  final bool _ownsHttp;

  /// Base back-off (tests set it to zero) and the sleep used between retries.
  Duration backoff = const Duration(milliseconds: 500);
  Future<void> Function(Duration) sleep = Future<void>.delayed;

  late final Messages messages;
  late final Domains domains;
  late final Templates templates;
  late final Audiences audiences;
  late final Broadcasts broadcasts;
  late final Suppressions suppressions;
  late final Webhooks webhooks;
  late final Inbound inbound;
  late final Stats stats;

  static final Random _random = Random.secure();

  static String? _env(String name) {
    try {
      final v = Platform.environment[name];
      return (v == null || v.isEmpty) ? null : v;
    } on UnsupportedError {
      return null;
    }
  }

  /// A random Idempotency-Key.
  static String newIdempotencyKey() =>
      List<int>.generate(16, (_) => _random.nextInt(256)).map((b) => b.toRadixString(16).padLeft(2, '0')).join();

  /// Closes the HTTP client when this client created it.
  void close() {
    if (_ownsHttp) _http.close();
  }

  /// Sends a request. Answers the decoded JSON (or the raw text with [raw]).
  Future<dynamic> request(
    String method,
    String path, {
    Map<String, Object?>? query,
    Object? body,
    bool idempotent = false,
    RequestOptions? options,
    bool raw = false,
  }) async {
    final key = options?.idempotencyKey ?? (idempotent ? newIdempotencyKey() : null);
    final retryable = method == 'GET' || method == 'DELETE' || method == 'PATCH' || key != null;
    final q = <String, String>{};
    query?.forEach((k, v) {
      if (v != null) q[k] = '$v';
    });
    final uri = Uri.parse('$baseUrl$path').replace(queryParameters: q.isEmpty ? null : q);
    final payload = body == null ? null : jsonEncode(body);
    final acc = options?.account ?? account;
    for (var attempt = 0; ; attempt++) {
      final req = http.Request(method, uri)
        ..headers['Authorization'] = 'Bearer $_apiKey'
        ..headers['Accept'] = 'application/json'
        ..headers['User-Agent'] = 'nexbit-send-dart/$version';
      if (payload != null) {
        req.headers['Content-Type'] = 'application/json';
        req.body = payload;
      }
      if (key != null) req.headers['Idempotency-Key'] = key;
      if (acc != null && acc.isNotEmpty) req.headers['Nexbit-Account'] = acc;
      http.Response res;
      try {
        res = await http.Response.fromStream(await _http.send(req).timeout(timeout)).timeout(timeout);
      } on TimeoutException catch (e) {
        if (retryable && attempt < maxRetries) {
          await sleep(_delay(attempt));
          continue;
        }
        throw NexbitConnectionException(
          'Nexbit Send: no answer within ${timeout.inMilliseconds} ms',
          timedOut: true,
          cause: e,
        );
      } on http.ClientException catch (e) {
        if (retryable && attempt < maxRetries) {
          await sleep(_delay(attempt));
          continue;
        }
        throw NexbitConnectionException('Nexbit Send: could not reach the API', cause: e);
      }
      if (res.statusCode >= 200 && res.statusCode < 300) {
        if (raw) return res.body;
        if (res.statusCode == 204 || res.bodyBytes.isEmpty) return null;
        return jsonDecode(utf8.decode(res.bodyBytes));
      }
      final ra = parseRetryAfter(res.headers['retry-after']);
      if ((res.statusCode == 429 || res.statusCode >= 500) && retryable && attempt < maxRetries) {
        await sleep(ra != null ? (ra > const Duration(minutes: 1) ? const Duration(minutes: 1) : ra) : _delay(attempt));
        continue;
      }
      throw _error(res, ra);
    }
  }

  /// Every item across pages.
  Stream<Map<String, dynamic>> paginate(String path, {Map<String, Object?>? query, RequestOptions? options}) async* {
    final q = <String, Object?>{...?query};
    while (true) {
      final page = await request('GET', path, query: q, options: options) as Map<String, dynamic>;
      for (final item in (page['data'] as List<dynamic>? ?? const <dynamic>[])) {
        yield item as Map<String, dynamic>;
      }
      final next = page['next_cursor'];
      if (page['has_more'] != true || next is! String || next.isEmpty) return;
      q['cursor'] = next;
    }
  }

  Duration _delay(int attempt) {
    final base = backoff.inMicroseconds * pow(2, attempt);
    final d = Duration(microseconds: (base / 2 + _random.nextDouble() * base / 2).round());
    return d > const Duration(seconds: 8) ? const Duration(seconds: 8) : d;
  }

  static NexbitSendException _error(http.Response res, Duration? ra) {
    Map<String, dynamic> e = const {};
    try {
      final env = jsonDecode(utf8.decode(res.bodyBytes));
      if (env is Map<String, dynamic> && env['error'] is Map<String, dynamic>) e = env['error'] as Map<String, dynamic>;
    } on FormatException {
      // Not JSON (a proxy's page): fall back to the status.
    }
    final s = res.statusCode;
    return NexbitSendException(
      status: s,
      type: e['type'] as String? ?? (s >= 500 ? 'internal' : 'invalid_request'),
      code: e['code'] as String? ?? 'http_$s',
      message: e['message'] as String? ?? 'Nexbit Send answered $s',
      param: e['param'] as String?,
      requestId: e['request_id'] as String? ?? res.headers['request-id'],
      retryAfter: ra,
    );
  }
}

/// A Retry-After value: delta seconds or an HTTP date.
Duration? parseRetryAfter(String? v, {DateTime? now}) {
  if (v == null) return null;
  final t = v.trim();
  if (t.isEmpty) return null;
  if (RegExp(r'^[0-9]+$').hasMatch(t)) return Duration(seconds: int.parse(t));
  try {
    final at = HttpDate.parse(t);
    final d = at.difference(now ?? DateTime.now());
    return d.isNegative ? Duration.zero : d;
  } on FormatException {
    return null;
  } on HttpException {
    return null;
  }
}
