import 'package:flutter/foundation.dart';

import '../api/api_client.dart';

/// Accumulated state for an infinite-scrolling list backed by the API's
/// page/pageSize pagination.
@immutable
class PagedState<T> {
  const PagedState({
    this.items = const [],
    this.page = 0,
    this.totalPages = 0,
    this.total = 0,
    this.loadingMore = false,
    this.error,
  });

  final List<T> items;
  final int page;
  final int totalPages;
  final int total;
  final bool loadingMore;

  /// A failure while appending a further page. The pages already loaded stay
  /// on screen; only the footer shows the problem.
  final Object? error;

  bool get hasMore => page < totalPages;
  bool get isEmpty => items.isEmpty;

  PagedState<T> copyWith({
    List<T>? items,
    int? page,
    int? totalPages,
    int? total,
    bool? loadingMore,
    Object? error,
    bool clearError = false,
  }) => PagedState<T>(
    items: items ?? this.items,
    page: page ?? this.page,
    totalPages: totalPages ?? this.totalPages,
    total: total ?? this.total,
    loadingMore: loadingMore ?? this.loadingMore,
    error: clearError ? null : (error ?? this.error),
  );

  PagedState<T> append(ApiPage<T> next) => PagedState<T>(
    items: [...items, ...next.data],
    page: next.page,
    totalPages: next.totalPages,
    total: next.total,
    loadingMore: false,
  );
}

/// Query parameters shared by every list endpoint.
@immutable
class ListQuery {
  const ListQuery({
    this.search = '',
    this.status = 'active',
    this.sort = 'name',
    this.direction = 'asc',
    this.pageSize = 20,
  });

  final String search;

  /// 'active' | 'inactive' | 'all'
  final String status;
  final String sort;
  final String direction;
  final int pageSize;

  ListQuery copyWith({
    String? search,
    String? status,
    String? sort,
    String? direction,
  }) => ListQuery(
    search: search ?? this.search,
    status: status ?? this.status,
    sort: sort ?? this.sort,
    direction: direction ?? this.direction,
    pageSize: pageSize,
  );

  /// Builds the query string for one endpoint.
  ///
  /// The server's query schemas are **strict objects** and differ per endpoint,
  /// so an unsupported parameter is rejected with 400 VALIDATION_ERROR rather
  /// than ignored. Each call site passes the exact set its endpoint documents
  /// in `openapi-v1.json`; `page` and `pageSize` are accepted everywhere.
  ///
  /// The allowlists below are pinned by a test against the published spec.
  Map<String, dynamic> toParams(int page, {Set<String> allow = everything}) => {
    'page': '$page',
    'pageSize': '$pageSize',
    if (allow.contains('search') && search.isNotEmpty) 'search': search,
    if (allow.contains('status')) 'status': status,
    if (allow.contains('sort')) 'sort': sort,
    if (allow.contains('direction')) 'direction': direction,
  };

  /// GET /products, /customers, /suppliers
  static const everything = {'search', 'status', 'sort', 'direction'};

  /// GET /erp/registers/:register — no sort and no direction.
  static const registers = {'search', 'status'};

  /// GET /erp/transactions — filtered by kind, with no active/inactive status.
  static const transactions = {'search', 'sort', 'direction'};

  /// GET /sales/invoices and /sales/receipts. Their status is a document
  /// state rather than active/inactive, so callers add it themselves.
  static const sales = {'search', 'sort', 'direction'};

  /// GET /finished-stock — ordered by name, so a direction but no sort key.
  static const stock = {'search', 'status', 'direction'};

  @override
  bool operator ==(Object other) =>
      other is ListQuery &&
      other.search == search &&
      other.status == status &&
      other.sort == sort &&
      other.direction == direction &&
      other.pageSize == pageSize;

  @override
  int get hashCode => Object.hash(search, status, sort, direction, pageSize);
}
