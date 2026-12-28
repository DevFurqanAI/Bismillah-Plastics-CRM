import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:uuid/uuid.dart';

import '../auth/auth_controller.dart';
import 'api_client.dart';
import 'api_exception.dart';

/// A posting that has been sent, or is about to be, and has no known result.
///
/// The body is frozen as the exact JSON first sent, `requestId` included. The
/// server recognises a repeat by that key and refuses a changed body under it,
/// so every retry has to be this text and nothing rebuilt from a form.
@immutable
class PendingSubmission {
  const PendingSubmission({
    required this.requestId,
    required this.userId,
    required this.path,
    required this.body,
    required this.label,
    required this.createdAt,
  });

  final String requestId;

  /// Whose posting this is. Only this account can look it up or finish it.
  final String userId;
  final String path;
  final String body;

  /// What it was, in words the user will recognise later.
  final String label;
  final DateTime createdAt;

  Map<String, dynamic> toJson() => {
    'requestId': requestId,
    'userId': userId,
    'path': path,
    'body': body,
    'label': label,
    'createdAt': createdAt.toIso8601String(),
  };

  static PendingSubmission? tryParse(Object? raw) {
    if (raw is! Map) return null;
    final createdAt = DateTime.tryParse('${raw['createdAt']}');
    final fields = [
      for (final key in ['requestId', 'userId', 'path', 'body', 'label'])
        raw[key],
    ];
    if (createdAt == null || fields.any((value) => value is! String)) {
      return null;
    }
    return PendingSubmission(
      requestId: fields[0] as String,
      userId: fields[1] as String,
      path: fields[2] as String,
      body: fields[3] as String,
      label: fields[4] as String,
      createdAt: createdAt,
    );
  }
}

/// Keeps unfinished postings across a restart. They hold customer and money
/// details, so they live in the same encrypted storage as the session.
class SubmissionStore {
  SubmissionStore([
    this._storage = const FlutterSecureStorage(aOptions: AndroidOptions()),
  ]);

  final FlutterSecureStorage _storage;
  static const _key = 'bp_pending_submissions';

  Future<List<PendingSubmission>> read() async {
    final raw = await _storage.read(key: _key);
    if (raw == null) return const [];
    try {
      return (jsonDecode(raw) as List)
          .map(PendingSubmission.tryParse)
          .nonNulls
          .toList();
    } on Object {
      return const [];
    }
  }

  Future<void> write(List<PendingSubmission> all) => all.isEmpty
      ? _storage.delete(key: _key)
      : _storage.write(
          key: _key,
          value: jsonEncode([for (final item in all) item.toJson()]),
        );
}

final submissionStoreProvider = Provider<SubmissionStore>(
  (ref) => SubmissionStore(),
);

sealed class SubmissionOutcome {
  const SubmissionOutcome();
}

/// The server recorded it, now or on an earlier attempt.
class SubmissionSaved extends SubmissionOutcome {
  const SubmissionSaved(this.data);

  final Map<String, dynamic> data;
}

/// The server refused it and recorded nothing. The user can correct and resend.
class SubmissionRejected extends SubmissionOutcome {
  const SubmissionRejected(this.failure);

  final ApiException failure;
}

/// Nobody knows yet. It stays in the journal until it is settled.
class SubmissionUnresolved extends SubmissionOutcome {
  const SubmissionUnresolved(
    this.pending,
    this.failure, {
    required this.keptOnDevice,
  });

  final PendingSubmission pending;
  final ApiException failure;

  /// Whether it would still be there after the app is closed.
  final bool keptOnDevice;
}

/// Unfinished postings of the signed-in account, oldest first.
final submissionsProvider =
    NotifierProvider<SubmissionController, List<PendingSubmission>>(
      SubmissionController.new,
    );

/// The only route by which this app sends a posting that moves money or stock,
/// or creates a customer, supplier, product, account, employee or category.
class SubmissionController extends Notifier<List<PendingSubmission>> {
  /// Everything in storage, including other accounts' entries on this phone.
  List<PendingSubmission> _all = const [];
  Future<void>? _loading;
  Future<void> _writes = Future.value();

  /// Storage could not be read, so it may hold entries nobody can see. Writing
  /// would erase them.
  bool _unread = false;
  bool _kept = true;

  /// False when this phone refused to store what is unsettled, which is then
  /// gone once the app closes. The user has to be told, not promised otherwise.
  bool get keptOnDevice => _kept;
  final _inFlight = <String>{};

  /// Keys with an attempt whose result was never learned.
  final _uncertain = <String>{};

  ApiClient get _client => ref.read(apiClientProvider);

  @override
  List<PendingSubmission> build() {
    ref.watch(accountProvider);
    unawaited(
      (_loading ??= _load()).then((_) {
        if (ref.mounted) _publish();
      }),
    );
    return _visible();
  }

  Future<void> _load() async {
    try {
      final stored = await ref.read(submissionStoreProvider).read();
      final known = {for (final item in _all) item.requestId};
      _all = [
        for (final item in stored)
          if (!known.contains(item.requestId)) item,
        ..._all,
      ];
      // Anything found at launch was interrupted, so its result is unknown.
      _uncertain.addAll([for (final item in stored) item.requestId]);
      _unread = false;
    } on Object {
      // Unreadable storage must not stop the app from working. It is tried
      // again before the next write.
      _unread = true;
    }
  }

  List<PendingSubmission> _visible() {
    final user = ref.read(accountProvider);
    return [
      for (final item in _all)
        if (item.userId == user && !_inFlight.contains(item.requestId)) item,
    ];
  }

  void _publish() => state = _visible();

  Future<void> _save() => _writes = _writes.then((_) async {
    if (_unread) await _load();
    final snapshot = List.of(_all);
    if (_unread) {
      _kept = snapshot.isEmpty;
      return;
    }
    try {
      await ref.read(submissionStoreProvider).write(snapshot);
      _kept = true;
    } on Object {
      // Still held in memory, which covers everything but a restart.
      _kept = snapshot.isEmpty;
    }
  });

  /// Sends a new posting. [body] must not carry a `requestId`; this adds it.
  Future<SubmissionOutcome> send({
    required String path,
    required Map<String, dynamic> body,
    required String label,
  }) async {
    await (_loading ??= _load());
    final key = const Uuid().v4();
    final pending = PendingSubmission(
      requestId: key,
      userId: ref.read(accountProvider) ?? '',
      path: path,
      body: jsonEncode({...body, 'requestId': key}),
      label: label,
      createdAt: DateTime.now().toUtc(),
    );
    _all = [..._all, pending];
    // Marked before the write so the entry is not announced as unconfirmed
    // while its first attempt is still running.
    _inFlight.add(key);
    // On disk before it is on the wire: the app can be killed at any moment
    // after the request leaves.
    await _save();
    return _attempt(pending);
  }

  /// Sends the same bytes again.
  Future<SubmissionOutcome> retry(PendingSubmission pending) async {
    if (!_inFlight.add(pending.requestId)) {
      return SubmissionUnresolved(
        pending,
        ApiException(
          statusCode: 0,
          code: 'IN_PROGRESS',
          message: 'This is already being sent.',
        ),
        keptOnDevice: _kept,
      );
    }
    _publish();
    return _attempt(pending);
  }

  Future<SubmissionOutcome> _attempt(PendingSubmission pending) async {
    final key = pending.requestId;
    try {
      final reply = await _client.post(
        pending.path,
        body: jsonDecode(pending.body),
      );
      final data = reply['data'];
      if (data is! Map) {
        throw ApiException(
          statusCode: 200,
          code: 'UNEXPECTED_RESPONSE',
          message: 'The CRM sent an answer this app could not read.',
        );
      }
      await _settle(key);
      return SubmissionSaved(data.cast<String, dynamic>());
    } on ApiException catch (failure) {
      if (_isFinal(failure, retrying: _uncertain.contains(key))) {
        // This attempt was refused, but an earlier one may still be on its way
        // and succeed. The user is about to correct and resend, so make sure.
        if (_uncertain.contains(key) && failure.code != 'REQUEST_DISCARDED') {
          try {
            final recorded = await _giveUp(key);
            if (recorded != null) {
              await _settle(key);
              return SubmissionSaved({'id': recorded});
            }
          } on ApiException catch (unsure) {
            return SubmissionUnresolved(pending, unsure, keptOnDevice: _kept);
          }
        }
        await _settle(key);
        return SubmissionRejected(failure);
      }
      _uncertain.add(key);
      return SubmissionUnresolved(pending, failure, keptOnDevice: _kept);
    } finally {
      _inFlight.remove(key);
      if (ref.mounted) _publish();
    }
  }

  /// Whether a failure proves nothing was, or will be, recorded.
  static bool _isFinal(ApiException failure, {required bool retrying}) {
    final status = failure.statusCode;
    // No answer, an unreadable one, or a fault part-way through.
    if (status < 400 || status >= 500 || status == 408 || status == 429) {
      return false;
    }
    // No error envelope, so a proxy answered and the CRM may never have.
    if (failure.code == 'UNKNOWN') return false;
    // Signed out: the entry is good and should be sent after signing in again.
    if (status == 401) return false;
    // Rolled back by the database; the same request is meant to be repeated.
    if (failure.code == 'TRANSACTION_CONFLICT') return false;
    // Access is checked before the server looks for an earlier attempt, so a
    // refusal here says nothing about whether that attempt was recorded.
    // So is the version of this app (426).
    if (status == 403 || status == 426) return !retrying;
    return true;
  }

  Future<void> _settle(String key) {
    _all = [
      for (final item in _all)
        if (item.requestId != key) item,
    ];
    _uncertain.remove(key);
    return _save();
  }

  /// Has the server refuse this key from now on. Returns the id of what it had
  /// recorded, or null once nothing was and nothing can be.
  ///
  /// Asking whether a record exists would not do: an attempt can still be
  /// waiting its turn there, or not have arrived. Throws unless the server says
  /// so in plain words; until then the entry has to be kept.
  Future<String?> _giveUp(String key) async {
    final reply = await _client.post(
      '/erp/requests/discard',
      body: {'requestId': key},
    );
    final result = reply['data'];
    if (result is Map && result['requestId'] == key) {
      if (result['committed'] == false) return null;
      if (result['committed'] == true && result['resultId'] is String) {
        return result['resultId'] as String;
      }
    }
    throw ApiException(
      statusCode: 200,
      code: 'UNEXPECTED_RESPONSE',
      message: 'The CRM sent an answer this app could not read.',
    );
  }

  /// Forgets an entry. Returns false, having settled it, if the server turned
  /// out to have recorded it. Throws, keeping it, when the server cannot be
  /// asked.
  Future<bool> discard(PendingSubmission pending) async {
    final recorded = await _giveUp(pending.requestId);
    await _settle(pending.requestId);
    if (ref.mounted) _publish();
    return recorded == null;
  }
}
