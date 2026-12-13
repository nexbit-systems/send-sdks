/// Any error answered by the Send API (CONTRACTS 11.2). [code] is stable; [message] is safe to show people.
class NexbitSendException implements Exception {
  NexbitSendException({
    required this.status,
    required this.type,
    required this.code,
    required this.message,
    this.param,
    this.requestId,
    this.retryAfter,
  });

  final int status;
  final String type;
  final String code;
  final String message;
  final String? param;
  final String? requestId;
  final Duration? retryAfter;

  @override
  String toString() => 'NexbitSendException($status $type/$code: $message)';
}

/// The request got no answer: network failure or timeout.
class NexbitConnectionException implements Exception {
  NexbitConnectionException(this.message, {this.timedOut = false, this.cause});

  final String message;
  final bool timedOut;
  final Object? cause;

  @override
  String toString() => 'NexbitConnectionException($message)';
}

/// A webhook delivery whose Nexbit-Signature does not check out. [reason] is malformed, expired or no_match.
class WebhookVerificationException implements Exception {
  WebhookVerificationException(this.reason, this.message);

  final String reason;
  final String message;

  @override
  String toString() => 'WebhookVerificationException($reason: $message)';
}
