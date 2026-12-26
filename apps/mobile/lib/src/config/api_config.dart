/// API connection settings, supplied at build time so no URL is ever hardcoded.
///
/// Pass the base URL when running:
///   flutter run --dart-define=API_BASE_URL=http://10.0.2.2:4000/api/v1
///
/// Emulator        -> http://10.0.2.2:4000/api/v1
/// Physical device -> http://127.0.0.1:4000/api/v1  (with: adb reverse tcp:4000 tcp:4000)
class ApiConfig {
  const ApiConfig._();

  static const baseUrl = String.fromEnvironment('API_BASE_URL');

  /// Sent on every request. The server skips the browser CSRF check only for
  /// native clients, and uses this to decide whether to issue a bearer token
  /// instead of a session cookie.
  static const clientHeader = {'X-BP-Client': 'native'};

  /// Writes serialise behind a single database advisory lock and the posting
  /// transaction allows 20s, plus up to 10s waiting for the lock. Timing out
  /// earlier than the server would abandon a request that still commits.
  static const connectTimeout = Duration(seconds: 10);
  static const writeTimeout = Duration(seconds: 60);

  static void assertConfigured() {
    if (baseUrl.isEmpty) {
      throw StateError(
        'API_BASE_URL is not set. Run with '
        '--dart-define=API_BASE_URL=http://10.0.2.2:4000/api/v1',
      );
    }
  }
}
