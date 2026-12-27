import 'dart:convert';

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

  static const _key = 'bp_session';

  /// Where versions before 1.1 kept the two halves separately.
  static const _oldTokenKey = 'bp_session_token';
  static const _oldExpiryKey = 'bp_session_expires_at';

  Future<StoredSession?> read() async {
    final raw = await _storage.read(key: _key);
    if (raw != null) {
      final parsed = _decode(raw);
      if (parsed == null) await clear();
      return parsed;
    }
    final token = await _storage.read(key: _oldTokenKey);
    final expiry = DateTime.tryParse(
      await _storage.read(key: _oldExpiryKey) ?? '',
    );
    if (token == null || expiry == null) return null;
    final session = StoredSession(token: token, expiresAt: expiry.toUtc());
    await write(session);
    return session;
  }

  /// One entry, so a token can never be paired with another session's expiry.
  Future<void> write(StoredSession session) async {
    await _storage.write(
      key: _key,
      value: jsonEncode({
        'token': session.token,
        'expiresAt': session.expiresAt.toUtc().toIso8601String(),
      }),
    );
    await _clearOld();
  }

  Future<void> clear() async {
    await _storage.delete(key: _key);
    await _clearOld();
  }

  Future<void> _clearOld() async {
    await _storage.delete(key: _oldTokenKey);
    await _storage.delete(key: _oldExpiryKey);
  }

  static StoredSession? _decode(String raw) {
    try {
      final json = jsonDecode(raw) as Map<String, dynamic>;
      return StoredSession(
        token: json['token'] as String,
        expiresAt: DateTime.parse(json['expiresAt'] as String).toUtc(),
      );
    } on Object {
      return null;
    }
  }
}
