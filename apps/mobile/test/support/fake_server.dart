import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:mobile/src/api/submission.dart';
import 'package:mobile/src/api/session_store.dart';

/// One request as the server saw it.
class Seen {
  Seen(this.method, this.path, this.query, this.body, this.token);

  final String method;
  final String path;
  final Map<String, dynamic> query;
  final Map<String, dynamic>? body;
  final String? token;

  @override
  String toString() => '$method $path';
}

/// A reply, or [Lost]: the server did the work and the answer never arrived.
class Reply {
  const Reply(this.status, [this.body]);
  const Reply.data(Object? data) : status = 200, body = data;

  Reply.error(this.status, String code, [String message = 'Refused.'])
    : body = {
        'error': {'code': code, 'message': message, 'requestId': 'r'},
      };

  final int status;
  final Object? body;
}

class Lost extends Reply {
  const Lost() : super(0);
}

/// Stands in for the network beneath Dio, so everything above it is real.
class FakeServer implements HttpClientAdapter {
  FakeServer(this.handler);

  FutureOr<Reply> Function(Seen request) handler;
  final seen = <Seen>[];

  Iterable<Seen> posts(String path) =>
      seen.where((r) => r.method == 'POST' && r.path == path);

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final bytes = <int>[];
    if (requestStream != null) {
      await for (final chunk in requestStream) {
        bytes.addAll(chunk);
      }
    }
    final request = Seen(
      options.method,
      options.uri.path.replaceFirst('/api/v1', ''),
      options.uri.queryParameters,
      bytes.isEmpty
          ? null
          : jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>,
      (options.headers['Authorization'] as String?)?.replaceFirst(
        'Bearer ',
        '',
      ),
    );
    seen.add(request);
    final reply = await handler(request);
    if (reply is Lost) {
      throw DioException(
        requestOptions: options,
        type: DioExceptionType.receiveTimeout,
      );
    }
    return ResponseBody.fromString(
      reply.body == null ? '' : jsonEncode(reply.body),
      reply.status,
      headers: {
        Headers.contentTypeHeader: ['application/json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// Secure storage held in memory. Survives a simulated restart.
class MemorySessionStore extends SessionStore {
  MemorySessionStore([this.session]);

  StoredSession? session;

  @override
  Future<StoredSession?> read() async => session;
  @override
  Future<void> write(StoredSession session) async => this.session = session;
  @override
  Future<void> clear() async => session = null;
}

StoredSession signedIn([String token = 'token-1']) => StoredSession(
  token: token,
  expiresAt: DateTime.now().toUtc().add(const Duration(days: 30)),
);

Map<String, dynamic> identity({
  String id = '826d2283-c56e-4343-827f-b9c91e829169',
  bool mustChangePassword = false,
}) => {
  'data': {
    'id': id,
    'email': 'owner@example.invalid',
    'displayName': 'Owner',
    'role': 'SUPER_ADMIN',
    'isActive': true,
    'mustChangePassword': mustChangePassword,
  },
  'expiresAt': '2099-01-01T00:00:00.000Z',
};

const allPermissions = {
  'data': {
    'role': 'SUPER_ADMIN',
    'permissions': [
      'erp.read',
      'erp.write',
      'sales.read',
      'sales.write',
      'stock.read',
      'stock.write',
      'customers.read',
      'customers.write',
      'suppliers.read',
      'suppliers.write',
      'products.read',
      'products.write',
      'users.read',
      'users.write',
    ],
  },
};

Map<String, dynamic> pageOf(
  List<Object?> rows, {
  int page = 1,
  int pages = 1,
}) => {
  'data': rows,
  'meta': {
    'page': page,
    'pageSize': 20,
    'total': rows.length * pages,
    'totalPages': pages,
  },
};

class MemorySubmissionStore extends SubmissionStore {
  List<PendingSubmission> saved = const [];

  @override
  Future<List<PendingSubmission>> read() async => saved;
  @override
  Future<void> write(List<PendingSubmission> all) async => saved = all;
}
