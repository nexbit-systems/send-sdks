import 'dart:convert';
import 'dart:io';

import 'package:nexbit_send/nexbit_send.dart';
import 'package:test/test.dart';

// The vector was made with the service's own signer (pkg/whsig); every Send SDK checks it.
final v = jsonDecode(File('test/send-webhook-vector.json').readAsStringSync()) as Map<String, dynamic>;
final body = utf8.encode(v['body'] as String);
final header = v['header'] as String;
final secret = v['secret'] as String;
final at = DateTime.fromMillisecondsSinceEpoch((v['timestamp'] as int) * 1000, isUtc: true);

void main() {
  test('accepts the service signature', () {
    final ev = verifyWebhook(payload: body, header: header, secrets: [secret], now: at);
    expect(ev['type'], 'message.delivered');
    expect(ev['id'], 'evt_01jd8x6x6p3v1k4m7q9r2s5t8w');
  });

  test('accepts the old secret during rotation', () {
    final ev = verifyWebhook(
      payload: body,
      header: header,
      secrets: ['whsec_other', v['old_secret'] as String],
      now: at.add(const Duration(seconds: 299)),
    );
    expect((ev['data'] as Map<String, dynamic>)['recipient'], 'ada@acme.test');
  });

  final refusals = <String, (List<int>, String?, String, DateTime, String)>{
    'changed body': (utf8.encode((v['body'] as String).replaceFirst('ada@', 'eve@')), header, secret, at, 'no_match'),
    'wrong secret': (body, header, 'whsec_wrong', at, 'no_match'),
    'too old': (body, header, secret, at.add(const Duration(seconds: 301)), 'expired'),
    'too new': (body, header, secret, at.subtract(const Duration(seconds: 301)), 'expired'),
    'no header': (body, null, secret, at, 'malformed'),
    'no signature': (body, 't=1764439445', secret, at, 'malformed'),
    'short signature': (body, 't=1764439445,v1=abcd', secret, at, 'malformed'),
    'negative t': (body, 't=-1,v1=${'0' * 64}', secret, at, 'malformed'),
    'part without =': (body, '$header,junk', secret, at, 'malformed'),
    'huge header': (body, 'a' * 5000, secret, at, 'malformed'),
  };
  refusals.forEach((name, c) {
    test('refuses $name', () {
      expect(
        () => verifyWebhook(payload: c.$1, header: c.$2, secrets: [c.$3], now: c.$4),
        throwsA(isA<WebhookVerificationException>().having((e) => e.reason, 'reason', c.$5)),
      );
    });
  });
}
