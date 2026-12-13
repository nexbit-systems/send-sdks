import 'dart:convert';

import 'package:crypto/crypto.dart';

import 'errors.dart';

/// The header carrying `t=<unix>,v1=<hex>[,v1=<hex>]` (CONTRACTS 11.6).
const String signatureHeader = 'Nexbit-Signature';

/// Checks a webhook delivery's Nexbit-Signature against the raw body and returns the decoded event.
///
/// Pass the body exactly as received. While you rotate a secret pass both secrets. Throws
/// [WebhookVerificationException] (reason malformed, expired or no_match).
Map<String, dynamic> verifyWebhook({
  required List<int> payload,
  required String? header,
  required List<String> secrets,
  Duration tolerance = const Duration(minutes: 5),
  DateTime? now,
}) {
  if (header == null || header.isEmpty || header.length > 4096) {
    throw WebhookVerificationException('malformed', 'Missing or malformed Nexbit-Signature header');
  }
  var ts = -1;
  final sigs = <String>[];
  for (final raw in header.split(',')) {
    final part = raw.trim();
    final i = part.indexOf('=');
    if (i < 0) throw WebhookVerificationException('malformed', 'Malformed Nexbit-Signature header');
    final k = part.substring(0, i);
    final v = part.substring(i + 1);
    if (k == 't') {
      if (!RegExp(r'^[0-9]{1,15}$').hasMatch(v)) {
        throw WebhookVerificationException('malformed', 'Malformed timestamp in Nexbit-Signature');
      }
      ts = int.parse(v);
    } else if (k == 'v1') {
      if (!RegExp(r'^[0-9a-fA-F]{64}$').hasMatch(v)) {
        throw WebhookVerificationException('malformed', 'Malformed signature in Nexbit-Signature');
      }
      sigs.add(v.toLowerCase());
    }
  }
  if (ts < 0 || sigs.isEmpty) {
    throw WebhookVerificationException('malformed', 'Nexbit-Signature has no timestamp or signature');
  }
  final current = (now ?? DateTime.now()).millisecondsSinceEpoch ~/ 1000;
  if ((current - ts).abs() > tolerance.inSeconds) {
    throw WebhookVerificationException('expired', 'Webhook timestamp is outside the tolerance');
  }
  final signed = <int>[...utf8.encode('$ts.'), ...payload];
  for (final s in secrets) {
    if (s.isEmpty) continue;
    final mac = Hmac(sha256, utf8.encode(s)).convert(signed).toString();
    for (final sig in sigs) {
      if (_equal(mac, sig)) return jsonDecode(utf8.decode(payload)) as Map<String, dynamic>;
    }
  }
  throw WebhookVerificationException('no_match', 'No signature matches the webhook secret');
}

bool _equal(String a, String b) {
  if (a.length != b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) {
    d |= a.codeUnitAt(i) ^ b.codeUnitAt(i);
  }
  return d == 0;
}
