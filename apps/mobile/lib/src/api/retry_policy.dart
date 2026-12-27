import 'api_exception.dart';

/// Whether a failed read is worth repeating without being asked.
///
/// Riverpod's own default repeats every failure up to ten times, including
/// refusals. That hammers a server that has already answered, and keeps
/// tripping the limiter when the answer was "too many requests".
Duration? retryRead(int retryCount, Object error) {
  if (error is! ApiException || retryCount >= 2) return null;
  final passing = error.isNetworkFailure || error.statusCode >= 500;
  return passing ? Duration(seconds: 1 << retryCount) : null;
}
