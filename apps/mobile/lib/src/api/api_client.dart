import 'package:dio/dio.dart';

import '../config/api_config.dart';
import 'api_exception.dart';

/// A page of records, matching the server's `{ data, meta }` envelope.
class ApiPage<T> {
  const ApiPage({
    required this.data,
    required this.page,
    required this.pageSize,
    required this.total,
    required this.totalPages,
  });

  final List<T> data;
  final int page;
  final int pageSize;
  final int total;
  final int totalPages;

  bool get hasMore => page < totalPages;

  /// Leaves rows out of this page without changing how many pages there are.
  ApiPage<T> where(bool Function(T) keep) => ApiPage<T>(
    data: data.where(keep).toList(),
    page: page,
    pageSize: pageSize,
    total: total,
    totalPages: totalPages,
  );

  ApiPage<R> map<R>(R Function(T) convert) => ApiPage<R>(
    data: data.map(convert).toList(),
    page: page,
    pageSize: pageSize,
    total: total,
    totalPages: totalPages,
  );
}

/// Thin wrapper over Dio that applies this API's conventions: the native client
/// header on every request, the bearer token when one exists, and the error
/// envelope translated into [ApiException].
///
/// Responses are enveloped — `{ data }` for a record, `{ data, meta }` for a
/// page — so callers get the unwrapped payload rather than digging through it.
class ApiClient {
  ApiClient({Dio? dio, this.tokenReader, HttpClientAdapter? transport})
    : _dio =
          dio ??
          Dio(
            BaseOptions(
              baseUrl: ApiConfig.baseUrl,
              connectTimeout: ApiConfig.connectTimeout,
              sendTimeout: ApiConfig.writeTimeout,
              receiveTimeout: ApiConfig.writeTimeout,
              contentType: Headers.jsonContentType,
              // Handle every status code here rather than letting Dio throw, so
              // the error envelope is parsed in one place.
              validateStatus: (status) => status != null,
            ),
          ) {
    _dio.options.headers.addAll(ApiConfig.clientHeader);
    if (transport != null) _dio.httpClientAdapter = transport;
  }

  final Dio _dio;

  /// Supplies the current bearer token, or null when signed out. A callback
  /// rather than a value so the client always reads the live token.
  final String? Function()? tokenReader;

  /// Called when the server no longer accepts the current session, so the app
  /// can route to login from one place instead of at every call site.
  void Function()? onUnauthorized;

  /// Called when the server says this account's access is not what it was.
  void Function()? onAccessStale;

  Future<Map<String, dynamic>> get(
    String path, {
    Map<String, dynamic>? query,
  }) => _send('GET', path, query: _clean(query));

  Future<Map<String, dynamic>> post(String path, {Object? body}) =>
      _send('POST', path, body: body);

  Future<Map<String, dynamic>> patch(String path, {Object? body}) =>
      _send('PATCH', path, body: body);

  Future<Map<String, dynamic>> put(String path, {Object? body}) =>
      _send('PUT', path, body: body);

  Future<Map<String, dynamic>> delete(String path) => _send('DELETE', path);

  /// Unwraps `{ data: {...} }` into the record itself.
  Future<Map<String, dynamic>> record(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    final body = await get(path, query: query);
    final data = body['data'];
    if (data is! Map) {
      throw ApiException(
        statusCode: 200,
        code: 'UNEXPECTED_RESPONSE',
        message: 'Unexpected response from the CRM. Reload and try again.',
      );
    }
    return data.cast<String, dynamic>();
  }

  /// Unwraps `{ data: [...], meta: {...} }` into a typed [Page].
  Future<ApiPage<T>> page<T>(
    String path,
    T Function(Map<String, dynamic>) parse, {
    Map<String, dynamic>? query,
  }) async {
    final body = await get(path, query: query);
    final data = body['data'];
    final meta = body['meta'];
    if (data is! List || meta is! Map) {
      throw ApiException(
        statusCode: 200,
        code: 'UNEXPECTED_RESPONSE',
        message:
            'Unexpected records response from the CRM. Reload and try again.',
      );
    }
    return ApiPage<T>(
      data: data
          .whereType<Map>()
          .map((row) => parse(row.cast<String, dynamic>()))
          .toList(),
      page: meta['page'] as int? ?? 1,
      pageSize: meta['pageSize'] as int? ?? 0,
      total: meta['total'] as int? ?? 0,
      totalPages: meta['totalPages'] as int? ?? 0,
    );
  }

  Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    Object? body,
    Map<String, dynamic>? query,
  }) async {
    // The token this request actually used, so a late refusal for an earlier
    // session cannot end the one that replaced it.
    final token = tokenReader?.call();
    final Response<dynamic> response;
    try {
      response = await _dio.request<dynamic>(
        path,
        data: body,
        queryParameters: query,
        options: Options(
          method: method,
          headers: {if (token != null) 'Authorization': 'Bearer $token'},
        ),
      );
    } on DioException catch (error) {
      // No HTTP response at all. For a write this is ambiguous: it may have
      // committed and the response was lost, so the caller must retry with the
      // same requestId rather than assume nothing happened.
      throw ApiException.network(error);
    }
    return _envelope(response, token);
  }

  Map<String, dynamic> _envelope(Response<dynamic> response, String? token) {
    final status = response.statusCode ?? 0;
    if (status >= 400) {
      final failure = ApiException.fromResponse(response);
      if (token != null && token == tokenReader?.call()) {
        // A mistyped code or password is also a 401, and is the form's to show.
        if (status == 401 && failure.code == 'UNAUTHORIZED') {
          onUnauthorized?.call();
        } else if (failure.isAccessStale) {
          onAccessStale?.call();
        }
      }
      throw failure;
    }
    final body = response.data;
    if (body == null) return const {};
    if (body is! Map) {
      throw ApiException(
        statusCode: status,
        code: 'UNEXPECTED_RESPONSE',
        message: 'Unexpected response from the CRM. Reload and try again.',
      );
    }
    return body.cast<String, dynamic>();
  }

  /// Drops null and empty values so they are not sent as empty query strings.
  Map<String, dynamic>? _clean(Map<String, dynamic>? query) {
    if (query == null) return null;
    final cleaned = <String, dynamic>{};
    query.forEach((key, value) {
      if (value != null && value != '') cleaned[key] = value;
    });
    return cleaned.isEmpty ? null : cleaned;
  }
}
