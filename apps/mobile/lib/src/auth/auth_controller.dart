import 'dart:async';

import 'package:dio/dio.dart' show HttpClientAdapter;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../api/api_exception.dart';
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

/// A session is stored but the server could not be reached to confirm it. The
/// token is kept: being offline is not a reason to make someone sign in again.
class AuthUnconfirmed extends AuthState {
  const AuthUnconfirmed(this.message);

  final String message;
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

/// The signed-in account's id, or null. Anything holding business data watches
/// this, so nothing loaded for one person is ever shown to the next.
final accountProvider = Provider<String?>((ref) {
  final auth = ref.watch(authControllerProvider);
  return auth is AuthSignedIn ? auth.identity.id : null;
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

/// Replaces the network transport in tests. Null means the real one.
final transportProvider = Provider<HttpClientAdapter?>((ref) => null);

final apiClientProvider = Provider<ApiClient>((ref) {
  final holder = ref.watch(_tokenHolderProvider);
  final client = ApiClient(
    tokenReader: () => holder.value,
    transport: ref.watch(transportProvider),
  );
  // One place decides what a 401 means, instead of every call site.
  client.onUnauthorized = () =>
      ref.read(authControllerProvider.notifier).handleRevokedSession();
  client.onAccessStale = () =>
      ref.read(authControllerProvider.notifier).refreshAccess();
  return client;
});

/// The API client for reading business data. A new value for each account, so
/// everything built on it is thrown away when the signed-in person changes.
final accountClientProvider = Provider<AccountClient>((ref) {
  ref.watch(accountProvider);
  return AccountClient(ref.watch(apiClientProvider));
});

class AccountClient {
  AccountClient(this.client);

  final ApiClient client;
}

final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => AuthRepository(ref.watch(apiClientProvider)),
);

final authControllerProvider = NotifierProvider<AuthController, AuthState>(
  AuthController.new,
);

/// Owns the session: restores it at launch, drives login and MFA, keeps it
/// renewed, and clears it on sign-out or revocation.
class AuthController extends Notifier<AuthState> {
  /// Advances whenever the session is replaced or ended. Work that waited on
  /// the network checks it before acting, so a slow reply about an old session
  /// cannot overwrite a newer one.
  int _epoch = 0;
  StoredSession? _session;
  Future<void> _storeQueue = Future.value();
  bool _renewing = false;
  bool _refreshing = false;

  @override
  AuthState build() {
    // Kick off restoration without blocking provider construction.
    Future.microtask(restore);
    return const AuthRestoring();
  }

  AuthRepository get _auth => ref.read(authRepositoryProvider);

  /// Makes [session] current, in memory at once and in storage in order.
  Future<void> _use(StoredSession? session) {
    _epoch++;
    _session = session;
    ref.read(_tokenHolderProvider).value = session?.token;
    return _persist(session);
  }

  Future<void> _persist(StoredSession? session) {
    final store = ref.read(sessionStoreProvider);
    return _storeQueue = _storeQueue.then((_) async {
      try {
        await (session == null ? store.clear() : store.write(session));
      } on Object {
        // The session still works until the app closes; signing in again then
        // is better than failing now.
      }
    });
  }

  /// Reads the stored token at launch and confirms it with the server, so a
  /// token the server already revoked does not present a signed-in shell.
  Future<void> restore() async {
    state = const AuthRestoring();
    StoredSession? stored;
    try {
      stored = _session ?? await ref.read(sessionStoreProvider).read();
    } on Object {
      stored = null;
    }
    if (stored == null) {
      state = const AuthSignedOut();
      return;
    }
    if (stored.isExpired) {
      await _use(null);
      state = const AuthSignedOut(
        message: 'Your session expired. Sign in again.',
      );
      return;
    }

    _session = stored;
    ref.read(_tokenHolderProvider).value = stored.token;
    final mine = ++_epoch;
    try {
      final next = await _load();
      if (mine != _epoch) return;
      state = next;
      await renewIfDue();
    } on ApiException catch (failure) {
      // A refused token has already been handled, and moved the epoch on.
      if (mine != _epoch) return;
      state = AuthUnconfirmed(failure.message);
    }
  }

  /// Identity first: an account that must change its password is refused
  /// everything else, its own permissions included.
  Future<AuthSignedIn> _load([Identity? known]) async {
    final identity = known ?? await _auth.me();
    return AuthSignedIn(
      identity: identity,
      permissions: identity.mustChangePassword
          ? const {}
          : await _auth.permissions(),
    );
  }

  /// Re-reads who this is and what they may do, after the server says it
  /// changed.
  Future<void> refreshAccess() async {
    if (_refreshing || state is! AuthSignedIn) return;
    _refreshing = true;
    final mine = _epoch;
    try {
      final next = await _load();
      if (mine == _epoch) state = next;
    } on ApiException {
      // A refused token is handled by the client; otherwise nothing is lost.
    } finally {
      _refreshing = false;
    }
  }

  /// Extends a session in its last days. Called on launch, on returning to the
  /// app and periodically, so a phone left open does not lapse mid-task.
  Future<void> renewIfDue() async {
    final session = _session;
    final signedIn = state;
    if (_renewing ||
        session == null ||
        !session.shouldRenew ||
        signedIn is! AuthSignedIn ||
        signedIn.identity.mustChangePassword) {
      return;
    }
    _renewing = true;
    final mine = _epoch;
    try {
      final expiresAt = await _auth.renew();
      if (mine != _epoch) return;
      _session = StoredSession(token: session.token, expiresAt: expiresAt);
      await _persist(_session);
    } on ApiException {
      // Renewal is opportunistic; the existing session is still valid.
    } finally {
      _renewing = false;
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
    // Backed out while the code was being checked: end what was just issued.
    if (state != pending) {
      ref.read(_tokenHolderProvider).value = session.token;
      final ending = _auth.logout();
      ref.read(_tokenHolderProvider).value = _session?.token;
      await ending;
      return;
    }
    await _use(
      StoredSession(token: session.token, expiresAt: session.expiresAt),
    );
    final mine = _epoch;
    try {
      final next = await _load(session.identity);
      if (mine == _epoch) state = next;
    } on ApiException catch (failure) {
      // Signed in, but the connection dropped before the app could be set up.
      if (mine == _epoch) state = AuthUnconfirmed(failure.message);
    }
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

  /// Sets the user's own password. Every session ends, so they sign in again.
  Future<void> changePassword({
    required String password,
    required String nextPassword,
    required String code,
  }) async {
    await _auth.changePassword(
      password: password,
      nextPassword: nextPassword,
      code: code,
    );
    await _use(null);
    state = const AuthSignedOut(
      message: 'Password changed. Sign in with your new password.',
    );
  }

  /// Returns new recovery codes and carries on with the replacement session.
  Future<List<String>> generateRecoveryCodes({
    required String password,
    required String code,
  }) async {
    final (codes, session) = await _auth.generateRecoveryCodes(
      password: password,
      code: code,
    );
    await _use(session);
    return codes;
  }

  /// Signs out here at once. Telling the server is best effort, so a phone
  /// with no signal does not appear stuck.
  Future<void> signOut() async {
    // Reads the token before the next line clears it.
    final revoking = _auth.logout();
    final cleared = _use(null);
    state = const AuthSignedOut();
    await Future.wait([cleared, revoking]);
  }

  /// The server refused the current session: it expired, or was revoked by a
  /// password change or an administrator.
  Future<void> handleRevokedSession() async {
    if (_session == null) return;
    final cleared = _use(null);
    state = const AuthSignedOut(
      message: 'Your session has ended. Sign in again.',
    );
    await cleared;
  }
}
