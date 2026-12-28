import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/paged_controller.dart';
import '../common/paged_query.dart';
import '../common/widgets/list_filters.dart';
import '../masters/master_models.dart';
import 'transaction_models.dart';

/// What each kind can be filtered by, as on the web.
ListFilters transactionFilters(TxKind kind) => ListFilters(
  dates: true,
  sorts: [
    ...SortOption.documents,
    if (!kind.isInventory) ...SortOption.amounts,
  ],
  statuses: {
    if (kind.isBill) ...{
      'OPEN': 'Awaiting payment',
      'PAID': 'Paid',
      'DRAFT': 'Draft',
    } else
      'POSTED': 'Posted',
    'REVERSED': 'Reversed',
    'REVERSAL': 'Reversal',
  },
  party: switch (kind) {
    TxKind.saleReturn || TxKind.customerRefund => MasterKind.customers,
    TxKind.purchaseReturn || TxKind.supplierRefund => MasterKind.suppliers,
    _ when kind.needsCustomer => MasterKind.customers,
    _ when kind.needsSupplier => MasterKind.suppliers,
    _ => null,
  },
  product: kind.isInventory && !kind.isMaterial,
  material:
      kind.isMaterial ||
      kind == TxKind.production ||
      kind.isBill ||
      kind == TxKind.purchaseReturn,
  employee: kind == TxKind.production,
  category: kind == TxKind.expense,
  amount: !kind.isInventory,
);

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

  // Newest first. Status is one of the kind's own filters.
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
