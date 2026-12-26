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
}

/// Thin wrapper over Dio that applies this API's conventions: the native client
/// header on every request, the bearer token when one exists, and the error
/// envelope translated into [ApiException].
///
/// Responses are enveloped — `{ data }` for a record, `{ data, meta }` for a
/// page — so callers get the unwrapped payload rather than digging through it.
class ApiClient {
  ApiClient({Dio? dio, this.tokenReader})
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
  }

  final Dio _dio;

  /// Supplies the current bearer token, or null when signed out. A callback
  /// rather than a value so the client always reads the live token.
  final String? Function()? tokenReader;

  /// Called when any request comes back 401, so the app can clear the session
  /// and route to login from one place instead of at every call site.
  void Function()? onUnauthorized;

  Options get _authorized {
    final token = tokenReader?.call();
    return Options(
      headers: {if (token != null) 'Authorization': 'Bearer $token'},
    );
  }

  Future<Map<String, dynamic>> get(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    final response = await _send(
      () => _dio.get<dynamic>(
        path,
        queryParameters: _clean(query),
        options: _authorized,
      ),
    );
    return _envelope(response);
  }

  Future<Map<String, dynamic>> post(String path, {Object? body}) async {
    final response = await _send(
      () => _dio.post<dynamic>(path, data: body, options: _authorized),
    );
    return _envelope(response);
  }

  Future<Map<String, dynamic>> patch(String path, {Object? body}) async {
    final response = await _send(
      () => _dio.patch<dynamic>(path, data: body, options: _authorized),
    );
    return _envelope(response);
  }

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

  Future<Response<dynamic>> _send(
    Future<Response<dynamic>> Function() request,
  ) async {
    try {
      return await request();
    } on DioException catch (error) {
      // No HTTP response at all. For a write this is ambiguous: it may have
      // committed and the response was lost, so the caller must retry with the
      // same requestId rather than assume nothing happened.
      throw ApiException.network(error);
    }
  }

  Map<String, dynamic> _envelope(Response<dynamic> response) {
    final status = response.statusCode ?? 0;
    if (status >= 400) {
      final failure = ApiException.fromResponse(response);
      if (failure.isUnauthorized) onUnauthorized?.call();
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
