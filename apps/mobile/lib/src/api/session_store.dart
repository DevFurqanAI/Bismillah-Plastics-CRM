import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// The stored session: an opaque bearer token plus the expiry the server
/// reported, so the app can renew before it lapses without a probe request.
class StoredSession {
  const StoredSession({required this.token, required this.expiresAt});

  final String token;
  final DateTime expiresAt;

  bool get isExpired => DateTime.now().toUtc().isAfter(expiresAt);

  /// Native sessions last 30 days. Renew well before the edge so a user who
  /// opens the app occasionally never gets logged out mid-task.
  bool get shouldRenew =>
      expiresAt.difference(DateTime.now().toUtc()) < const Duration(days: 5);
}

/// Persists the session token in the Android Keystore.
///
/// v11 defaults are RSA-OAEP key wrapping with AES-GCM data encryption and need
/// no configuration. `resetOnError` defaults to true, so an entry that cannot be
/// decrypted (for example after a restore to a new device) is cleared rather
/// than thrown — a null read simply means "signed out".
class SessionStore {
  const SessionStore([
    this._storage = const FlutterSecureStorage(aOptions: AndroidOptions()),
  ]);

  final FlutterSecureStorage _storage;

  static const _tokenKey = 'bp_session_token';
  static const _expiryKey = 'bp_session_expires_at';

  Future<StoredSession?> read() async {
    final token = await _storage.read(key: _tokenKey);
    final expiry = await _storage.read(key: _expiryKey);
    if (token == null || expiry == null) return null;

    final expiresAt = DateTime.tryParse(expiry);
    if (expiresAt == null) {
      // Unparseable expiry means a corrupt entry; discard rather than guess.
      await clear();
      return null;
    }
    return StoredSession(token: token, expiresAt: expiresAt.toUtc());
  }

  Future<void> write(StoredSession session) async {
    await _storage.write(key: _tokenKey, value: session.token);
    await _storage.write(
      key: _expiryKey,
      value: session.expiresAt.toUtc().toIso8601String(),
    );
  }

  Future<void> clear() async {
    await _storage.delete(key: _tokenKey);
    await _storage.delete(key: _expiryKey);
  }
}
