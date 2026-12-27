import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/paged_controller.dart';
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

  /// A supplier's bills that still have something owing.
  Future<ApiPage<Transaction>> openBills(
    String supplierId,
    String search,
    int page,
  ) => _client.page<Transaction>(
    '/erp/transactions',
    Transaction.fromJson,
    query: {
      'page': '$page',
      'pageSize': '20',
      'search': search,
      'kind': TxKind.purchase.wire,
      'partyId': supplierId,
      'status': 'OPEN',
    },
  );
}

final transactionRepositoryProvider = Provider<TransactionRepository>(
  (ref) => TransactionRepository(ref.watch(accountClientProvider).client),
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
  ListQuery build() {
    ref.watch(accountProvider);
    return const ListQuery(sort: 'date', direction: 'desc');
  }

  void update(ListQuery query) => state = query;
}

final txListProvider =
    AsyncNotifierProvider.family<
      TxListController,
      PagedState<Transaction>,
      TxKind
    >(TxListController.new);

class TxListController extends PagedController<Transaction> {
  TxListController(this.kind);

  final TxKind kind;

  @override
  void watchInputs() {
    ref.watch(transactionRepositoryProvider);
    ref.watch(txQueryProvider(kind));
  }

  @override
  Future<ApiPage<Transaction>> fetch(int page) => ref
      .read(transactionRepositoryProvider)
      .list(kind, ref.read(txQueryProvider(kind)), page);
}

final transactionProvider = FutureProvider.family<Transaction, String>(
  (ref, id) => ref.watch(transactionRepositoryProvider).get(id),
);
