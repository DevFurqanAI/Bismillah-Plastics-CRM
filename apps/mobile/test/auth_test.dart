import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/api/api_exception.dart';
import 'package:mobile/src/api/session_store.dart';
import 'package:mobile/src/auth/auth_models.dart';

void main() {
  group('ApiException', () {
    test('parses the API error envelope including field errors', () {
      // Captured verbatim from the server for an invoice with a bad requestId.
      final response = Response<dynamic>(
        requestOptions: RequestOptions(path: '/sales/invoices'),
        statusCode: 400,
        data: {
          'error': {
            'code': 'VALIDATION_ERROR',
            'message': 'Please correct the request fields.',
            'fieldErrors': {
              'requestId': ['Invalid value.'],
              'lines': ['Invalid value.'],
            },
            'requestId': '34afcf75-53de-4713-9f06-6ac452b8cd2f',
          },
        },
      );

      final failure = ApiException.fromResponse(response);

      expect(failure.code, 'VALIDATION_ERROR');
      expect(failure.message, 'Please correct the request fields.');
      expect(failure.requestId, '34afcf75-53de-4713-9f06-6ac452b8cd2f');
      expect(failure.fieldErrors['lines'], ['Invalid value.']);
      expect(failure.isValidation, isTrue);
      expect(failure.isConflict, isFalse);
      expect(failure.isTransient, isFalse);
    });

    test('classifies a business conflict as non-retryable', () {
      final failure = ApiException.fromResponse(
        Response<dynamic>(
          requestOptions: RequestOptions(path: '/sales/invoices'),
          statusCode: 409,
          data: {
            'error': {
              'code': 'INSUFFICIENT_STOCK',
              'message': 'Insufficient stock for 20 litre bottle.',
              'requestId': '5df188b0-33db-4f35-91ae-fc6ee2e9c51b',
            },
          },
        ),
      );

      expect(failure.isConflict, isTrue);
      expect(failure.isTransient, isFalse);
      // The message is safe to show the user as-is.
      expect(failure.message, contains('Insufficient stock'));
    });

    test('survives a non-envelope body instead of crashing the parser', () {
      // A proxy or crash page can return HTML; this must degrade, not throw.
      final failure = ApiException.fromResponse(
        Response<dynamic>(
          requestOptions: RequestOptions(path: '/health'),
          statusCode: 502,
          data: '<html>Bad Gateway</html>',
        ),
      );

      expect(failure.code, 'UNKNOWN');
      expect(failure.message, isNotEmpty);
      expect(failure.isTransient, isTrue);
      expect(failure.fieldErrors, isEmpty);
    });

    test('marks a lost connection as a network failure, not a rejection', () {
      final failure = ApiException.network(
        DioException(
          requestOptions: RequestOptions(path: '/sales/invoices'),
          type: DioExceptionType.receiveTimeout,
        ),
      );

      // Ambiguous: the write may have committed. Retry with the same requestId.
      expect(failure.isNetworkFailure, isTrue);
      expect(failure.statusCode, 0);
    });
  });

  group('MfaChallenge', () {
    test('parses an enrollment challenge and builds the otpauth URI', () {
      // Captured from POST /auth/login on a first sign-in.
      final challenge = MfaChallenge.fromJson({
        'kind': 'enroll',
        'challenge': 'QbNHNyLdrVXSSO3csRXzrvBb1MwPoqx4uV5iRtaNV4I',
        'expiresAt': '2026-12-26T09:57:08.093Z',
        'setupKey': 'U3FUZMECA45XL7ANKVCKK7E26IVPVB7Q',
      });

      expect(challenge.isEnrollment, isTrue);
      expect(challenge.setupKey, 'U3FUZMECA45XL7ANKVCKK7E26IVPVB7Q');

      final uri = challenge.otpauthUri('owner@example.invalid');
      expect(uri, startsWith('otpauth://totp/'));
      // How the entry is named in the authenticator app; same as the web QR.
      expect(
        Uri.decodeComponent(Uri.parse(uri).path),
        '/Bismillah Plastics CRM:owner@example.invalid',
      );
      expect(uri, contains('issuer=Bismillah%20Plastics%20CRM'));
      expect(uri, contains('secret=U3FUZMECA45XL7ANKVCKK7E26IVPVB7Q'));
      // Must match the server's TOTP implementation exactly.
      expect(uri, contains('algorithm=SHA1'));
      expect(uri, contains('digits=6'));
      expect(uri, contains('period=30'));
    });

    test('parses a verify challenge with no setup key', () {
      final challenge = MfaChallenge.fromJson({
        'kind': 'verify',
        'challenge': 'QbNHNyLdrVXSSO3csRXzrvBb1MwPoqx4uV5iRtaNV4I',
        'expiresAt': '2026-12-26T09:57:08.093Z',
      });

      expect(challenge.isEnrollment, isFalse);
      expect(challenge.setupKey, isNull);
    });
  });

  group('AuthSession', () {
    test('parses the bearer token and identity from a native verify', () {
      // Captured from POST /auth/mfa/verify with X-BP-Client: native.
      final session = AuthSession.fromJson({
        'data': {
          'id': '826d2283-c56e-4343-827f-b9c91e829169',
          'email': 'owner@example.invalid',
          'displayName': 'Owner',
          'role': 'SUPER_ADMIN',
          'isActive': true,
        },
        'expiresAt': '2027-01-25T09:52:08.154Z',
        'token': '1tkYjuGbW45XKli-KZnnOAGEFma6vITx1BHiRWhCdfQ',
      });

      expect(session.token, '1tkYjuGbW45XKli-KZnnOAGEFma6vITx1BHiRWhCdfQ');
      expect(session.identity.isSuperAdmin, isTrue);
      expect(session.identity.displayName, 'Owner');
      expect(session.expiresAt.isUtc, isTrue);
    });
  });

  group('StoredSession', () {
    test('detects an expired session', () {
      final session = StoredSession(
        token: 'x',
        expiresAt: DateTime.now().toUtc().subtract(const Duration(minutes: 1)),
      );
      expect(session.isExpired, isTrue);
    });

    test('flags renewal only as the 30-day window runs down', () {
      final fresh = StoredSession(
        token: 'x',
        expiresAt: DateTime.now().toUtc().add(const Duration(days: 30)),
      );
      final stale = StoredSession(
        token: 'x',
        expiresAt: DateTime.now().toUtc().add(const Duration(days: 2)),
      );

      expect(fresh.isExpired, isFalse);
      expect(fresh.shouldRenew, isFalse);
      expect(stale.isExpired, isFalse);
      expect(stale.shouldRenew, isTrue);
    });
  });
}
