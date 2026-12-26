import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/paged_query.dart';
import 'transaction_models.dart';

class TransactionRepository {
  const TransactionRepository(this._client);

  final ApiClient _client;

  Future<ApiPage<Transaction>> list(TxKind kind, ListQuery query, int page) =>
      _client.page<Transaction>(
        '/erp/transactions',
        Transaction.fromJson,
        query: {
          ...query.toParams(page, allow: ListQuery.transactions),
          'kind': kind.wire,
        },
      );

  Future<Transaction> get(String id) async =>
      Transaction.fromJson(await _client.record('/erp/transactions/$id'));

  /// Creates any transaction kind. [body] must already carry `requestId`;
  /// the caller owns that key so a retry replays rather than double-posts.
  Future<Transaction> create(Map<String, dynamic> body) async {
    final response = await _client.post('/erp/transactions', body: body);
    return Transaction.fromJson(response['data'] as Map<String, dynamic>);
  }

  /// Receives a draft purchase bill: adds stock and optionally pays it.
  Future<Transaction> receive(
    String id, {
    required String requestId,
    String paid = '0.00',
    String? accountId,
  }) async {
    final response = await _client.post(
      '/erp/transactions/$id/receive',
      body: {'requestId': requestId, 'paid': paid, 'accountId': ?accountId},
    );
    return Transaction.fromJson(response['data'] as Map<String, dynamic>);
  }

  /// Cancels a draft, or reverses a posted transaction by creating a linked
  /// reversal. Returns the cancelled draft or the new reversal row.
  Future<Transaction> reverse(
    String id, {
    required String requestId,
    required String date,
    required String notes,
  }) async {
    final response = await _client.post(
      '/erp/transactions/$id/reverse',
      body: {'requestId': requestId, 'date': date, 'notes': notes},
    );
    return Transaction.fromJson(response['data'] as Map<String, dynamic>);
  }
}

final transactionRepositoryProvider = Provider<TransactionRepository>(
  (ref) => TransactionRepository(ref.watch(apiClientProvider)),
);

final txQueryProvider =
    NotifierProvider.family<TxQueryController, ListQuery, TxKind>(
      TxQueryController.new,
    );

class TxQueryController extends Notifier<ListQuery> {
  TxQueryController(this.kind);

  final TxKind kind;

  // Transactions sort newest first by date; there is no status filter.
  @override
  ListQuery build() => const ListQuery(sort: 'date', direction: 'desc');

  void update(ListQuery query) => state = query;
}

final txListProvider =
    AsyncNotifierProvider.family<
      TxListController,
      PagedState<Transaction>,
      TxKind
    >(TxListController.new);

class TxListController extends AsyncNotifier<PagedState<Transaction>> {
  TxListController(this.kind);

  final TxKind kind;

  @override
  Future<PagedState<Transaction>> build() async {
    final query = ref.watch(txQueryProvider(kind));
    final first = await ref
        .read(transactionRepositoryProvider)
        .list(kind, query, 1);
    return const PagedState<Transaction>().append(first);
  }

  Future<void> refresh() async {
    state = await AsyncValue.guard(() async {
      final query = ref.read(txQueryProvider(kind));
      final first = await ref
          .read(transactionRepositoryProvider)
          .list(kind, query, 1);
      return const PagedState<Transaction>().append(first);
    });
  }

  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || current.loadingMore || !current.hasMore) return;

    state = AsyncData(current.copyWith(loadingMore: true, clearError: true));
    try {
      final query = ref.read(txQueryProvider(kind));
      final next = await ref
          .read(transactionRepositoryProvider)
          .list(kind, query, current.page + 1);
      state = AsyncData(current.append(next));
    } catch (error) {
      state = AsyncData(current.copyWith(loadingMore: false, error: error));
    }
  }
}

final transactionProvider = FutureProvider.family<Transaction, String>(
  (ref, id) => ref.read(transactionRepositoryProvider).get(id),
);
