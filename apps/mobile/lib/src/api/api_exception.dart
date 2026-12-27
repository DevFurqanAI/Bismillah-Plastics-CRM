import 'package:dio/dio.dart';

/// A failure returned by the CRM API, parsed from its error envelope:
/// `{ "error": { "code", "message", "requestId", "fieldErrors"? } }`
class ApiException implements Exception {
  ApiException({
    required this.statusCode,
    required this.code,
    required this.message,
    this.requestId,
    this.fieldErrors = const {},
  });

  /// A problem found on the phone, before anything was sent.
  ApiException.local(String message)
    : this(statusCode: 400, code: 'INCOMPLETE_FORM', message: message);

  final int statusCode;
  final String code;

  /// Safe to show to the user. The server never echoes submitted values back.
  final String message;
  final String? requestId;

  /// Keyed by dotted field path, or `_form` for whole-body problems.
  final Map<String, List<String>> fieldErrors;

  /// The credential is missing, expired or revoked.
  bool get isUnauthorized => statusCode == 401;

  /// A business rule rejected this, for example INSUFFICIENT_STOCK. The request
  /// was understood; retrying it unchanged will fail the same way.
  bool get isConflict => statusCode == 409;

  /// The account must choose its own password, or its access changed while a
  /// request was waiting. Either way the app's idea of the user is out of date.
  bool get isAccessStale =>
      code == 'PASSWORD_CHANGE_REQUIRED' || code == 'ACCESS_CHANGED';

  /// Request schema validation failed; inspect [fieldErrors].
  bool get isValidation => statusCode == 400;

  /// Worth retrying with the same idempotency key.
  bool get isTransient =>
      statusCode == 408 || statusCode == 429 || statusCode >= 500;

  /// Builds from a response that carries the API's error envelope. Falls back to
  /// a generic message when the body is not shaped as expected, so a proxy or
  /// HTML error page cannot crash the parser.
  factory ApiException.fromResponse(Response<dynamic> response) {
    final status = response.statusCode ?? 0;
    final body = response.data;
    final error = body is Map && body['error'] is Map
        ? (body['error'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};

    final rawFields = error['fieldErrors'];
    final fieldErrors = <String, List<String>>{};
    if (rawFields is Map) {
      rawFields.forEach((key, value) {
        if (value is List) {
          fieldErrors['$key'] = value.map((item) => '$item').toList();
        }
      });
    }

    return ApiException(
      statusCode: status,
      code: error['code'] as String? ?? 'UNKNOWN',
      message: error['message'] as String? ?? _fallbackMessage(status),
      requestId: error['requestId'] as String?,
      fieldErrors: fieldErrors,
    );
  }

  /// Network-level failure: no HTTP response at all.
  factory ApiException.network(DioException cause) => ApiException(
    statusCode: 0,
    code: 'NETWORK_UNAVAILABLE',
    message: switch (cause.type) {
      DioExceptionType.connectionTimeout ||
      DioExceptionType.sendTimeout ||
      DioExceptionType.receiveTimeout => 'The server took too long to respond. Check your connection and try again.',
      _ =>
        'Could not reach the server. Check that it is running and try again.',
    },
  );

  static String _fallbackMessage(int status) => switch (status) {
    401 => 'Your session has ended. Sign in again.',
    403 => 'You do not have permission to do that.',
    404 => 'That record no longer exists.',
    429 => 'Too many attempts. Wait a moment and try again.',
    >= 500 => 'The server had a problem. Try again shortly.',
    _ => 'The request could not be completed.',
  };

  /// A network failure may mean the write committed but the response was lost,
  /// so it is never safe to assume nothing happened — only to retry with the
  /// same idempotency key.
  bool get isNetworkFailure => statusCode == 0;

  @override
  String toString() => 'ApiException($statusCode $code): $message';
}
