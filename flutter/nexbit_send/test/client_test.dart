import 'dart:async';
import 'dart:convert';
import 'dart:io' show HttpDate;

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:nexbit_send/nexbit_send.dart';
import 'package:nexbit_send/src/client.dart' show parseRetryAfter;
import 'package:test/test.dart';

/// An in-process stand-in for the Send API: queue answers, read back the requests.
class Fake {
  final seen = <http.Request>[];
  final queue = <Object>[];
  final slept = <Duration>[];

  MockClient get client => MockClient((req) async {
    seen.add(req);
    final a = queue.isEmpty
        ? http.Response('{"error":{"type":"not_found","code":"none_queued","message":"none"}}', 404)
        : queue.removeAt(0);
    if (a is Exception) throw a;
    if (a is Future<http.Response> Function()) return a();
    return a as http.Response;
  });

  NexbitSend send({int maxRetries = 2, Duration timeout = const Duration(seconds: 30)}) {
    final s = NexbitSend(
      apiKey: 'nbk_test_abc',
      baseUrl: 'https://send.test',
      httpClient: client,
      maxRetries: maxRetries,
      timeout: timeout,
    );
    s.sleep = (d) async => slept.add(d);
    return s;
  }

  Map<String, dynamic> body([int i = -1]) => jsonDecode(seen[i < 0 ? seen.length + i : i].body) as Map<String, dynamic>;
}

http.Response json(int status, Object body, {Map<String, String> headers = const {}}) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json', ...headers});

const accepted = {
  'id': 'msg_1',
  'object': 'message',
  'status': 'queued',
  'recipients': [
    {'id': 'rcp_1', 'address': 'ada@example.test', 'status': 'queued'},
  ],
};
const busy = {
  'error': {'type': 'rate_limited', 'code': 'rate_limited', 'message': 'Slow down', 'request_id': 'req_7'},
};
const msg = {'from': 'a@b.example', 'to': 'c@d.example', 'text': 'x'};

void main() {
  test('send carries the key, a user agent and an automatic Idempotency-Key', () async {
    final f = Fake()..queue.add(json(202, accepted));
    final r = await f.send().messages.send({
      'from': 'Kolade <hi@kolade.example>',
      'to': 'ada@example.test',
      'subject': 'Hi',
      'text': 'Hello ₦',
    });
    expect(r['id'], 'msg_1');
    final s = f.seen.single;
    expect([s.method, s.url.toString()], ['POST', 'https://send.test/v1/messages']);
    expect(s.headers['Authorization'], 'Bearer nbk_test_abc');
    expect(s.headers['User-Agent'], startsWith('nexbit-send-dart/'));
    expect(s.headers['Idempotency-Key']!.length, greaterThanOrEqualTo(16));
    expect(f.body()['text'], 'Hello ₦');
  });

  test('own key and sub-account', () async {
    final f = Fake()..queue.add(json(202, accepted));
    await f.send().messages.send(
      msg,
      options: const RequestOptions(idempotencyKey: 'order-42', account: 'acc_9'),
    );
    expect(f.seen.single.headers['Idempotency-Key'], 'order-42');
    expect(f.seen.single.headers['Nexbit-Account'], 'acc_9');
  });

  group('retries', () {
    final cases = <String, (List<Object>, String?, int)>{
      '503 then ok': ([json(503, {}), json(202, accepted)], null, 2),
      '429 honours Retry-After': (
        [
          json(429, busy, headers: {'retry-after': '1'}),
          json(202, accepted),
        ],
        null,
        2,
      ),
      'gives up': ([json(429, busy), json(429, busy), json(429, busy)], 'rate_limited', 3),
      '422 not retried': (
        [
          json(422, {
            'error': {'type': 'invalid_request', 'code': 'missing_field', 'message': 'to is required', 'param': 'to'},
          }),
        ],
        'missing_field',
        1,
      ),
      'non-JSON error': ([http.Response('<html>', 400)], 'http_400', 1),
    };
    cases.forEach((name, c) {
      test(name, () async {
        final f = Fake()..queue.addAll(c.$1);
        Object? err;
        try {
          await f.send().messages.send(msg);
        } catch (e) {
          err = e;
        }
        if (c.$2 == null) {
          expect(err, isNull);
        } else {
          expect((err as NexbitSendException).code, c.$2);
        }
        expect(f.seen.length, c.$3);
        expect(f.seen.map((r) => r.headers['Idempotency-Key']).toSet().length, 1);
        if (name.contains('Retry-After')) expect(f.slept, [const Duration(seconds: 1)]);
      });
    });
  });

  test('error fields', () async {
    final f = Fake()..queue.add(json(429, busy, headers: {'retry-after': '3'}));
    final e = await f.send(maxRetries: 0).messages.get('msg_1').then<Object?>((_) => null, onError: (Object e) => e);
    final x = e as NexbitSendException;
    expect([x.status, x.type, x.requestId, x.retryAfter], [429, 'rate_limited', 'req_7', const Duration(seconds: 3)]);
    expect(x.toString(), contains('rate_limited'));
  });

  test('a POST without a key is not retried', () async {
    final f = Fake()..queue.addAll([json(503, {}), json(200, {})]);
    await expectLater(f.send().messages.cancel('msg_1'), throwsA(isA<NexbitSendException>()));
    expect(f.seen.length, 1);
  });

  test('network errors and timeouts', () async {
    final f = Fake()
      ..queue.addAll([
        http.ClientException('refused'),
        http.ClientException('refused'),
        http.ClientException('refused'),
      ]);
    await expectLater(f.send().messages.get('msg_1'), throwsA(isA<NexbitConnectionException>()));
    expect(f.seen.length, 3);

    final g = Fake()..queue.add(() => Completer<http.Response>().future);
    final e = await g
        .send(maxRetries: 0, timeout: const Duration(milliseconds: 20))
        .messages
        .get('msg_1')
        .then<Object?>((_) => null, onError: (Object e) => e);
    expect((e as NexbitConnectionException).timedOut, isTrue);
  });

  test('batch', () async {
    final f = Fake()
      ..queue.add(
        json(202, {
          'object': 'list',
          'data': [
            accepted,
            {...accepted, 'id': 'msg_2'},
          ],
        }),
      );
    final r = await f.send().messages.batch([
      {
        'from': 'a@b.example',
        'to': 'ada@example.test',
        'template_id': 'welcome',
        'template_data': {'first_name': 'Ada'},
      },
      {
        'from': 'a@b.example',
        'to': 'bisi@example.test',
        'template_id': 'welcome',
        'template_data': {'first_name': 'Bisi'},
      },
    ]);
    expect(r.map((m) => m['id']), ['msg_1', 'msg_2']);
    final sent = (f.body()['messages'] as List<dynamic>).cast<Map<String, dynamic>>();
    expect(sent.map((m) => (m['template_data'] as Map<String, dynamic>)['first_name']), ['Ada', 'Bisi']);
  });

  test('pagination', () async {
    final f = Fake()
      ..queue.addAll([
        json(200, {
          'data': [
            {'id': 'msg_1'},
            {'id': 'msg_2'},
          ],
          'has_more': true,
          'next_cursor': 'c2',
        }),
        json(200, {
          'data': [
            {'id': 'msg_3'},
          ],
          'has_more': false,
        }),
      ]);
    final ids = await f.send().messages.all(query: {'status': 'delivered', 'limit': 2}).map((m) => m['id']).toList();
    expect(ids, ['msg_1', 'msg_2', 'msg_3']);
    expect(f.seen[1].url.queryParameters, {'status': 'delivered', 'limit': '2', 'cursor': 'c2'});
  });

  test('paths', () async {
    final calls = <(String, String, Future<Object?> Function(NexbitSend))>[
      ('POST', '/v1/domains/dom_1/verify', (c) => c.domains.verify('dom_1')),
      (
        'POST',
        '/v1/templates/order-receipt/render',
        (c) => c.templates.render('order-receipt', data: {'total': '₦25,000'}),
      ),
      (
        'POST',
        '/v1/templates/tpl_1/versions',
        (c) => c.templates.createVersion('tpl_1', {'subject': 's', 'html': '<p>h</p>'}),
      ),
      (
        'POST',
        '/v1/audiences/aud_1/contacts',
        (c) => c.audiences.contacts.upsert('aud_1', [
          {'email': 'a@b.example'},
        ]),
      ),
      (
        'DELETE',
        '/v1/audiences/aud_1/contacts/a%2Bb%40c.example',
        (c) => c.audiences.contacts.delete('aud_1', 'a+b@c.example'),
      ),
      ('POST', '/v1/broadcasts/bc_1/send', (c) => c.broadcasts.send('bc_1')),
      ('DELETE', '/v1/suppressions/old%40example.test', (c) => c.suppressions.delete('old@example.test')),
      ('POST', '/v1/webhooks/wh_1/rotate-secret', (c) => c.webhooks.rotateSecret('wh_1')),
      ('POST', '/v1/webhooks/wh_1/deliveries/whd_2/retry', (c) => c.webhooks.retryDelivery('wh_1', 'whd_2')),
      (
        'POST',
        '/v1/inbound/routes',
        (c) => c.inbound.routes.create({'recipient': 'support@in.kolade.example', 'actions': <Object>[]}),
      ),
      ('GET', '/v1/stats', (c) => c.stats.get(interval: 'day', groupBy: 'tag')),
    ];
    for (final (method, path, call) in calls) {
      final f = Fake()..queue.add(json(200, {}));
      await call(f.send());
      expect(
        [f.seen.single.method, f.seen.single.url.path.replaceAll('+', '%2B').replaceAll('@', '%40')],
        [method, path.replaceAll('+', '%2B')],
      );
    }
    final f = Fake()..queue.add(json(200, {}));
    await f.send().broadcasts.send('bc_1');
    expect(f.seen.single.body, '{}');
  });

  test('raw inbound mail', () async {
    final f = Fake()..queue.add(http.Response('From: a@b.example\r\n\r\nhi', 200));
    expect(await f.send().inbound.messages.raw('inm_1'), startsWith('From: a@b.example'));
  });

  test('needs a key', () {
    expect(() => NexbitSend(apiKey: ''), throwsArgumentError);
  });

  test('parseRetryAfter', () {
    final now = DateTime.fromMillisecondsSinceEpoch(10000, isUtc: true);
    expect(parseRetryAfter('5', now: now), const Duration(seconds: 5));
    expect(parseRetryAfter(null), isNull);
    expect(parseRetryAfter('soon'), isNull);
    expect(
      parseRetryAfter(HttpDate.format(DateTime.fromMillisecondsSinceEpoch(13000, isUtc: true)), now: now),
      const Duration(seconds: 3),
    );
  });
}
