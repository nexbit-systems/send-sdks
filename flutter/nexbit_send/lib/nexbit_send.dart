/// The official Dart client for Nexbit Send.
///
/// For servers only: an API key in an app can be read by anyone who installs it.
///
/// ```dart
/// final send = NexbitSend(apiKey: Platform.environment['NEXBIT_SEND_API_KEY']!);
/// final res = await send.messages.send({'from': 'orders@kolade.example', 'to': 'ada@example.com', 'subject': 'Hi', 'text': 'Hello'});
/// ```
library;

export 'src/client.dart' show NexbitSend, RequestOptions, defaultBaseUrl, version;
export 'src/errors.dart';
export 'src/resources.dart';
export 'src/webhooks.dart';
