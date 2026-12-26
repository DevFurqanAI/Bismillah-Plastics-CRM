import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../api/session_store.dart';
import 'auth_models.dart';
import 'auth_repository.dart';

/// Where the user is in the authentication flow. The router redirects on this.
sealed class AuthState {
  const AuthState();
}

/// Reading secure storage at launch. Show a splash, decide nothing yet.
class AuthRestoring extends AuthState {
  const AuthRestoring();
}

class AuthSignedOut extends AuthState {
  const AuthSignedOut({this.message});

  /// Why the session ended, when it was not a deliberate sign-out — for
  /// example after the server revoked it.
  final String? message;
}

/// Password accepted; awaiting a TOTP code for [challenge].
class AuthAwaitingMfa extends AuthState {
  const AuthAwaitingMfa({required this.challenge, required this.email});

  final MfaChallenge challenge;
  final String email;
}

class AuthSignedIn extends AuthState {
  const AuthSignedIn({required this.identity, this.permissions = const {}});

  final Identity identity;

  /// Fetched from /access/me so the UI never hardcodes the server's policy.
  final Set<String> permissions;
}

/// Permissions for the signed-in account, or empty when signed out.
final permissionsProvider = Provider<Set<String>>((ref) {
  final auth = ref.watch(authControllerProvider);
  return auth is AuthSignedIn ? auth.permissions : const {};
});

final sessionStoreProvider = Provider<SessionStore>(
  (ref) => const SessionStore(),
);

/// Holds the in-memory token so the client can attach it synchronously on every
/// request without awaiting secure storage.
final _tokenHolderProvider = Provider<_TokenHolder>((ref) => _TokenHolder());

class _TokenHolder {
  String? value;
}

final apiClientProvider = Provider<ApiClient>((ref) {
  final holder = ref.watch(_tokenHolderProvider);
  final client = ApiClient(tokenReader: () => holder.value);
  // One place decides what a 401 means, instead of every call site.
  client.onUnauthorized = () =>
      ref.read(authControllerProvider.notifier).handleRevokedSession();
  return client;
});

final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => AuthRepository(ref.watch(apiClientProvider)),
);

final authControllerProvider = NotifierProvider<AuthController, AuthState>(
  AuthController.new,
);

/// Owns the session: restores it at launch, drives login and MFA, and clears it
/// on sign-out or revocation.
class AuthController extends Notifier<AuthState> {
  @override
  AuthState build() {
    // Kick off restoration without blocking provider construction.
    Future.microtask(restore);
    return const AuthRestoring();
  }

  SessionStore get _store => ref.read(sessionStoreProvider);
  AuthRepository get _auth => ref.read(authRepositoryProvider);
  _TokenHolder get _token => ref.read(_tokenHolderProvider);

  /// Reads the stored token at launch and confirms it with the server, so a
  /// token the server already revoked does not present a signed-in shell.
  Future<void> restore() async {
    final stored = await _store.read();
    if (stored == null) {
      state = const AuthSignedOut();
      return;
    }
    if (stored.isExpired) {
      await _store.clear();
      state = const AuthSignedOut(
        message: 'Your session expired. Sign in again.',
      );
      return;
    }

    _token.value = stored.token;
    try {
      final identity = await _auth.me();
      state = AuthSignedIn(
        identity: identity,
        permissions: await _auth.permissions(),
      );
      if (stored.shouldRenew) await _renewQuietly(stored);
    } catch (error) {
      // A 401 is routed through handleRevokedSession by the client; anything
      // else (offline at launch) must not silently discard a valid token.
      if (state is! AuthSignedOut) {
        state = const AuthSignedOut(
          message: 'Could not reach the server. Sign in again when connected.',
        );
        _token.value = null;
      }
    }
  }

  Future<void> _renewQuietly(StoredSession stored) async {
    try {
      final expiresAt = await _auth.renew();
      await _store.write(
        StoredSession(token: stored.token, expiresAt: expiresAt),
      );
    } catch (_) {
      // Renewal is opportunistic; the existing session is still valid.
    }
  }

  /// Step 1 of signing in. Throws [ApiException] for the screen to display.
  Future<void> submitPassword({
    required String email,
    required String password,
  }) async {
    final challenge = await _auth.login(email: email, password: password);
    state = AuthAwaitingMfa(challenge: challenge, email: email);
  }

  /// Step 2. On success the token is persisted and the router moves to the app.
  Future<void> submitMfaCode(String code) async {
    final pending = state;
    if (pending is! AuthAwaitingMfa) return;

    final session = await _auth.verifyMfa(
      challenge: pending.challenge.challenge,
      code: code,
    );
    _token.value = session.token;
    await _store.write(
      StoredSession(token: session.token, expiresAt: session.expiresAt),
    );
    state = AuthSignedIn(
      identity: session.identity,
      permissions: await _auth.permissions(),
    );
  }

  /// Redeems a recovery code, replacing the pending challenge with a fresh
  /// enrollment challenge for a new authenticator.
  Future<void> submitRecoveryCode(String code) async {
    final pending = state;
    if (pending is! AuthAwaitingMfa) return;

    final replacement = await _auth.redeemRecoveryCode(
      challenge: pending.challenge.challenge,
      code: code,
    );
    state = AuthAwaitingMfa(challenge: replacement, email: pending.email);
  }

  /// Backs out of the code screen and abandons the challenge server-side.
  Future<void> cancelMfa() async {
    final pending = state;
    state = const AuthSignedOut();
    if (pending is AuthAwaitingMfa) {
      await _auth.cancelChallenge(pending.challenge.challenge);
    }
  }

  Future<void> signOut() async {
    await _auth.logout();
    _token.value = null;
    await _store.clear();
    state = const AuthSignedOut();
  }

  /// Invoked when any request returns 401 — the server revoked or expired this
  /// session, for example after a password change or an administrator
  /// deactivating the account.
  Future<void> handleRevokedSession() async {
    if (state is AuthSignedOut) return;
    _token.value = null;
    await _store.clear();
    state = const AuthSignedOut(
      message: 'Your session has ended. Sign in again.',
    );
  }
}
