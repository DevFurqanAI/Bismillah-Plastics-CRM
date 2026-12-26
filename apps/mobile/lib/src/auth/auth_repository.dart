import '../api/api_client.dart';
import '../api/api_exception.dart';
import 'auth_models.dart';

/// Wraps the /auth endpoints. Holds no state; the controller owns that.
class AuthRepository {
  const AuthRepository(this._client);

  final ApiClient _client;

  /// Step 1. Validates the password and returns a challenge. No session is
  /// issued yet, and no token exists until [verifyMfa] succeeds.
  Future<MfaChallenge> login({
    required String email,
    required String password,
  }) async {
    final body = await _client.post(
      '/auth/login',
      body: {'email': email, 'password': password},
    );
    return MfaChallenge.fromJson(body);
  }

  /// Step 2. Completes enrollment or verifies a TOTP code, and returns the
  /// bearer token for this device.
  Future<AuthSession> verifyMfa({
    required String challenge,
    required String code,
  }) async {
    final body = await _client.post(
      '/auth/mfa/verify',
      body: {'challenge': challenge, 'code': code},
    );
    return AuthSession.fromJson(body);
  }

  /// Consumes a single-use recovery code and returns a fresh enroll challenge
  /// so the user can register a replacement authenticator. Revokes all sessions.
  Future<MfaChallenge> redeemRecoveryCode({
    required String challenge,
    required String code,
  }) async {
    final body = await _client.post(
      '/auth/mfa/recover',
      body: {'challenge': challenge, 'code': code},
    );
    return MfaChallenge.fromJson(body);
  }

  /// Abandons a pending challenge, for example when the user backs out of the
  /// code screen. Idempotent.
  Future<void> cancelChallenge(String challenge) async {
    try {
      await _client.post('/auth/mfa/cancel', body: {'challenge': challenge});
    } on ApiException {
      // Best effort: the challenge may already be gone, and the user is
      // leaving the screen either way.
    }
  }

  /// Confirms the stored token is still valid and returns the current account.
  Future<Identity> me() async {
    final body = await _client.record('/auth/me');
    return Identity.fromJson(body);
  }

  /// The exact permission strings this account holds. Drive the UI from these
  /// rather than from the role name, so the client never second-guesses the
  /// server's policy.
  Future<Set<String>> permissions() async {
    final body = await _client.record('/access/me');
    final raw = body['permissions'];
    if (raw is! List) return const {};
    return raw.map((value) => '$value').toSet();
  }

  /// Extends a native session without re-entering the password or a TOTP code.
  /// Only works while the session is still valid.
  Future<DateTime> renew() async {
    final body = await _client.post('/auth/session/renew');
    return DateTime.tryParse(body['expiresAt'] as String? ?? '')?.toUtc() ??
        DateTime.now().toUtc();
  }

  /// Revokes the presented token. Safe to call with an already-dead token.
  Future<void> logout() async {
    try {
      await _client.post('/auth/logout');
    } on ApiException {
      // The local session is being discarded regardless of the response.
    }
  }
}
