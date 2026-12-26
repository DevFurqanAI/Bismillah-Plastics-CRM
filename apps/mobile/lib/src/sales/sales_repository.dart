import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/paged_query.dart';
import 'sales_models.dart';

/// Which ledger to read: /erp/ledgers/:scope/:id.
enum LedgerScope {
  customers('customers', 'Customer ledger'),
  suppliers('suppliers', 'Supplier ledger'),
  accounts('accounts', 'Account statement');

  const LedgerScope(this.path, this.title);

  final String path;
  final String title;
}

class SalesRepository {
  const SalesRepository(this._client);

  final ApiClient _client;

  /// This endpoint takes no search or status parameter — only a customer and
  /// a date range.
  Future<ApiPage<Invoice>> invoices(
    ListQuery query,
    int page, {
    String? customerId,
    String? from,
    String? to,
  }) => _client.page<Invoice>(
    '/sales/invoices',
    Invoice.fromJson,
    query: {
      ...query.toParams(page, allow: ListQuery.sales),
      'customerId': ?customerId,
      'from': ?from,
      'to': ?to,
    },
  );

  Future<Invoice> invoice(String id) async =>
      Invoice.fromJson(await _client.record('/sales/invoices/$id'));

  Future<Invoice> createInvoice(Map<String, dynamic> body) async {
    final response = await _client.post('/sales/invoices', body: body);
    return Invoice.fromJson(response['data'] as Map<String, dynamic>);
  }

  /// Issues a draft: deducts stock, snapshots unit costs and optionally
  /// records an immediate payment.
  Future<Invoice> issue(
    String id, {
    required String requestId,
    String paid = '0.00',
    String? accountId,
  }) async {
    final response = await _client.post(
      '/sales/invoices/$id/issue',
      body: {'requestId': requestId, 'paid': paid, 'accountId': ?accountId},
    );
    return Invoice.fromJson(response['data'] as Map<String, dynamic>);
  }

  /// Cancels a draft, or reverses a posted invoice by creating a linked
  /// reversal. Receipts must be reversed first.
  Future<Invoice> cancel(
    String id, {
    required String requestId,
    required String date,
    required String notes,
  }) async {
    final response = await _client.post(
      '/sales/invoices/$id/cancel',
      body: {'requestId': requestId, 'date': date, 'notes': notes},
    );
    return Invoice.fromJson(response['data'] as Map<String, dynamic>);
  }

  Future<Receipt> addReceipt(Map<String, dynamic> body) async {
    final response = await _client.post('/sales/receipts', body: body);
    return Receipt.fromJson(response['data'] as Map<String, dynamic>);
  }

  Future<Receipt> reverseReceipt(
    String id, {
    required String requestId,
    required String date,
    required String notes,
  }) async {
    final response = await _client.post(
      '/sales/receipts/$id/reverse',
      body: {'requestId': requestId, 'date': date, 'notes': notes},
    );
    return Receipt.fromJson(response['data'] as Map<String, dynamic>);
  }

  Future<Ledger> ledger(
    LedgerScope scope,
    String id, {
    int page = 1,
    String? from,
    String? to,
  }) async {
    final body = await _client.get(
      '/erp/ledgers/${scope.path}/$id',
      query: {'page': '$page', 'pageSize': '50', 'from': ?from, 'to': ?to},
    );
    return Ledger.fromJson(body);
  }

  /// Stock levels. This endpoint has a direction but no sort key.
  Future<ApiPage<StockLevel>> stock(ListQuery query, int page) =>
      _client.page<StockLevel>(
        '/finished-stock',
        StockLevel.fromJson,
        query: query.toParams(page, allow: ListQuery.stock),
      );

  Future<ApiPage<StockMovement>> movements(String productId, int page) =>
      _client.page<StockMovement>(
        '/finished-stock/$productId/movements',
        StockMovement.fromJson,
        // Pagination only on this one.
        query: {'page': '$page', 'pageSize': '20'},
      );

  Future<void> openingStock(Map<String, dynamic> body) =>
      _client.post('/finished-stock/opening', body: body);
}

final salesRepositoryProvider = Provider<SalesRepository>(
  (ref) => SalesRepository(ref.watch(apiClientProvider)),
);

/// Invoice list filters. Sorted newest first.
final invoiceQueryProvider =
    NotifierProvider<InvoiceQueryController, ListQuery>(
      InvoiceQueryController.new,
    );

class InvoiceQueryController extends Notifier<ListQuery> {
  @override
  ListQuery build() => const ListQuery(sort: 'date', direction: 'desc');

  void update(ListQuery query) => state = query;
}

final invoiceListProvider =
    AsyncNotifierProvider<InvoiceListController, PagedState<Invoice>>(
      InvoiceListController.new,
    );

class InvoiceListController extends AsyncNotifier<PagedState<Invoice>> {
  @override
  Future<PagedState<Invoice>> build() async {
    final query = ref.watch(invoiceQueryProvider);
    final first = await ref.read(salesRepositoryProvider).invoices(query, 1);
    return const PagedState<Invoice>().append(first);
  }

  Future<void> refresh() async {
    state = await AsyncValue.guard(() async {
      final query = ref.read(invoiceQueryProvider);
      final first = await ref.read(salesRepositoryProvider).invoices(query, 1);
      return const PagedState<Invoice>().append(first);
    });
  }

  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || current.loadingMore || !current.hasMore) return;

    state = AsyncData(current.copyWith(loadingMore: true, clearError: true));
    try {
      final query = ref.read(invoiceQueryProvider);
      final next = await ref
          .read(salesRepositoryProvider)
          .invoices(query, current.page + 1);
      state = AsyncData(current.append(next));
    } catch (error) {
      state = AsyncData(current.copyWith(loadingMore: false, error: error));
    }
  }
}

final invoiceProvider = FutureProvider.family<Invoice, String>(
  (ref, id) => ref.read(salesRepositoryProvider).invoice(id),
);

final ledgerProvider = FutureProvider.family<Ledger, (LedgerScope, String)>(
  (ref, key) => ref.read(salesRepositoryProvider).ledger(key.$1, key.$2),
);

/// Stock levels for the inventory screen.
final stockQueryProvider = NotifierProvider<StockQueryController, ListQuery>(
  StockQueryController.new,
);

class StockQueryController extends Notifier<ListQuery> {
  @override
  ListQuery build() => const ListQuery(status: 'active');

  void update(ListQuery query) => state = query;
}

final stockListProvider =
    AsyncNotifierProvider<StockListController, PagedState<StockLevel>>(
      StockListController.new,
    );

class StockListController extends AsyncNotifier<PagedState<StockLevel>> {
  @override
  Future<PagedState<StockLevel>> build() async {
    final query = ref.watch(stockQueryProvider);
    final first = await ref.read(salesRepositoryProvider).stock(query, 1);
    return const PagedState<StockLevel>().append(first);
  }

  Future<void> refresh() async {
    state = await AsyncValue.guard(() async {
      final query = ref.read(stockQueryProvider);
      final first = await ref.read(salesRepositoryProvider).stock(query, 1);
      return const PagedState<StockLevel>().append(first);
    });
  }

  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || current.loadingMore || !current.hasMore) return;

    state = AsyncData(current.copyWith(loadingMore: true, clearError: true));
    try {
      final query = ref.read(stockQueryProvider);
      final next = await ref
          .read(salesRepositoryProvider)
          .stock(query, current.page + 1);
      state = AsyncData(current.append(next));
    } catch (error) {
      state = AsyncData(current.copyWith(loadingMore: false, error: error));
    }
  }
}

final movementsProvider = FutureProvider.family<ApiPage<StockMovement>, String>(
  (ref, productId) => ref.read(salesRepositoryProvider).movements(productId, 1),
);
