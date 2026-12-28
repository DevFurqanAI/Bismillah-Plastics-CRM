import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/business_date.dart';
import '../common/paged_controller.dart';
import '../common/paged_query.dart';
import '../common/widgets/list_filters.dart';
import '../masters/master_models.dart';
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

  Future<ApiPage<Invoice>> invoices(
    ListQuery query,
    int page, {
    String? status,
  }) => _client.page<Invoice>(
    '/sales/invoices',
    Invoice.fromJson,
    query: {
      ...query.toParams(page, allow: ListQuery.sales),
      'status': ?status,
    },
  );

  Future<Invoice> invoice(String id) async =>
      Invoice.fromJson(await _client.record('/sales/invoices/$id'));

  Future<ApiPage<Receipt>> receipts(ListQuery query, int page) =>
      _client.page<Receipt>(
        '/sales/receipts',
        Receipt.fromJson,
        query: query.toParams(page, allow: ListQuery.sales),
      );

  /// The rates agreed with one customer.
  Future<ApiPage<CustomerPrice>> prices(String customerId, int page) =>
      _client.page<CustomerPrice>(
        '/sales/prices/$customerId',
        CustomerPrice.fromJson,
        query: {'page': '$page', 'pageSize': '20'},
      );

  /// The agreed rate for one product, or null when there is none and the
  /// product's standard price applies.
  Future<CustomerPrice?> price(String customerId, String productId) async {
    final data = (await _client.get(
      '/sales/prices/$customerId/$productId',
    ))['data'];
    return data is Map
        ? CustomerPrice.fromJson(data.cast<String, dynamic>())
        : null;
  }

  /// Safe to repeat: the revision makes a second save of the same change fail
  /// instead of applying twice.
  Future<void> savePrice({
    required String customerId,
    required String productId,
    required String rate,
    required int expectedRevision,
  }) => _client.put(
    '/sales/prices',
    body: {
      'customerId': customerId,
      'productId': productId,
      'rate': rate,
      'expectedRevision': expectedRevision,
    },
  );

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

  Future<ApiPage<StockMovement>> movements(
    String productId,
    int page,
    DateRange? range,
  ) => _client.page<StockMovement>(
    '/finished-stock/$productId/movements',
    StockMovement.fromJson,
    query: {
      'page': '$page',
      'pageSize': '20',
      'from': ?range?.from,
      'to': ?range?.to,
    },
  );
}

final salesRepositoryProvider = Provider<SalesRepository>(
  (ref) => SalesRepository(ref.watch(accountClientProvider).client),
);

/// Which invoices to list. Null shows every one.
enum InvoiceFilter {
  all('All', null),
  open('To collect', 'OPEN'),
  draft('Drafts', 'DRAFT'),
  unpaid('Unpaid', 'UNPAID'),
  partlyPaid('Partially paid', 'PARTIALLY_PAID'),
  paid('Paid', 'PAID'),
  cancelled('Cancelled', 'CANCELLED'),
  reversed('Reversed', 'REVERSED'),
  reversal('Reversals', 'REVERSAL');

  const InvoiceFilter(this.label, this.wire);

  final String label;
  final String? wire;
}

const invoiceFilters = ListFilters(
  dates: true,
  sorts: [...SortOption.documents, ...SortOption.amounts],
  party: MasterKind.customers,
  partyKey: 'customerId',
);

const receiptFilters = ListFilters(
  dates: true,
  sorts: [...SortOption.documents, ...SortOption.amounts],
  statuses: {'ACTIVE': 'Recorded', 'REVERSED': 'Reversed'},
  party: MasterKind.customers,
  partyKey: 'customerId',
);

final invoiceFilterProvider =
    NotifierProvider<InvoiceFilterController, InvoiceFilter>(
      InvoiceFilterController.new,
    );

class InvoiceFilterController extends Notifier<InvoiceFilter> {
  @override
  InvoiceFilter build() {
    ref.watch(accountProvider);
    return InvoiceFilter.all;
  }

  void select(InvoiceFilter filter) => state = filter;
}

/// Invoice list search and order. Sorted newest first.
final invoiceQueryProvider =
    NotifierProvider<InvoiceQueryController, ListQuery>(
      InvoiceQueryController.new,
    );

class InvoiceQueryController extends Notifier<ListQuery> {
  @override
  ListQuery build() {
    ref.watch(accountProvider);
    return const ListQuery(sort: 'date', direction: 'desc');
  }

  void update(ListQuery query) => state = query;
}

final invoiceListProvider =
    AsyncNotifierProvider<InvoiceListController, PagedState<Invoice>>(
      InvoiceListController.new,
    );

class InvoiceListController extends PagedController<Invoice> {
  @override
  void watchInputs() {
    ref.watch(salesRepositoryProvider);
    ref.watch(invoiceQueryProvider);
    ref.watch(invoiceFilterProvider);
  }

  @override
  Future<ApiPage<Invoice>> fetch(int page) => ref
      .read(salesRepositoryProvider)
      .invoices(
        ref.read(invoiceQueryProvider),
        page,
        status: ref.read(invoiceFilterProvider).wire,
      );
}

final invoiceProvider = FutureProvider.family<Invoice, String>(
  (ref, id) => ref.watch(salesRepositoryProvider).invoice(id),
);

final receiptProvider = FutureProvider.family<Receipt, String>(
  (ref, id) async => Receipt.fromJson(
    await ref.watch(accountClientProvider).client.record('/sales/receipts/$id'),
  ),
);

final receiptQueryProvider =
    NotifierProvider<ReceiptQueryController, ListQuery>(
      ReceiptQueryController.new,
    );

class ReceiptQueryController extends Notifier<ListQuery> {
  @override
  ListQuery build() {
    ref.watch(accountProvider);
    return const ListQuery(sort: 'date', direction: 'desc');
  }

  void update(ListQuery query) => state = query;
}

final receiptListProvider =
    AsyncNotifierProvider<ReceiptListController, PagedState<Receipt>>(
      ReceiptListController.new,
    );

class ReceiptListController extends PagedController<Receipt> {
  @override
  void watchInputs() {
    ref.watch(salesRepositoryProvider);
    ref.watch(receiptQueryProvider);
  }

  @override
  Future<ApiPage<Receipt>> fetch(int page) => ref
      .read(salesRepositoryProvider)
      .receipts(ref.read(receiptQueryProvider), page);
}

final priceListProvider =
    AsyncNotifierProvider.family<
      PriceListController,
      PagedState<CustomerPrice>,
      String
    >(PriceListController.new);

class PriceListController extends PagedController<CustomerPrice> {
  PriceListController(this.customerId);

  final String customerId;

  @override
  void watchInputs() => ref.watch(salesRepositoryProvider);

  @override
  Future<ApiPage<CustomerPrice>> fetch(int page) =>
      ref.read(salesRepositoryProvider).prices(customerId, page);
}

/// The days a ledger covers. Null shows everything.
final ledgerRangeProvider =
    NotifierProvider.family<
      LedgerRangeController,
      Period?,
      (LedgerScope, String)
    >(LedgerRangeController.new);

class LedgerRangeController extends Notifier<Period?> {
  LedgerRangeController(this.key);

  final (LedgerScope, String) key;

  @override
  Period? build() => null;

  void select(Period? period) => state = period;
}

final ledgerProvider =
    AsyncNotifierProvider.family<
      LedgerController,
      PagedState<LedgerEntry>,
      (LedgerScope, String)
    >(LedgerController.new);

class LedgerController extends PagedController<LedgerEntry> {
  LedgerController(this.key);

  final (LedgerScope, String) key;

  /// Name and balances, which every page of one ledger repeats.
  Ledger? summary;

  @override
  void watchInputs() {
    ref.watch(salesRepositoryProvider);
    ref.watch(ledgerRangeProvider(key));
  }

  @override
  Future<ApiPage<LedgerEntry>> fetch(int page) async {
    final period = ref.read(ledgerRangeProvider(key));
    final range = period?.range;
    final ledger = await ref
        .read(salesRepositoryProvider)
        .ledger(key.$1, key.$2, page: page, from: range?.from, to: range?.to);
    if (period == ref.read(ledgerRangeProvider(key))) summary = ledger;
    return ApiPage(
      data: ledger.entries,
      page: ledger.page,
      pageSize: 50,
      total: ledger.total,
      totalPages: ledger.totalPages,
    );
  }
}

/// Stock levels for the inventory screen.
final stockQueryProvider = NotifierProvider<StockQueryController, ListQuery>(
  StockQueryController.new,
);

class StockQueryController extends Notifier<ListQuery> {
  @override
  ListQuery build() {
    ref.watch(accountProvider);
    return const ListQuery(status: 'active');
  }

  void update(ListQuery query) => state = query;
}

final stockListProvider =
    AsyncNotifierProvider<StockListController, PagedState<StockLevel>>(
      StockListController.new,
    );

class StockListController extends PagedController<StockLevel> {
  @override
  void watchInputs() {
    ref.watch(salesRepositoryProvider);
    ref.watch(stockQueryProvider);
  }

  @override
  Future<ApiPage<StockLevel>> fetch(int page) => ref
      .read(salesRepositoryProvider)
      .stock(ref.read(stockQueryProvider), page);
}

/// The days a product's movements cover. Null shows everything.
final movementPeriodProvider =
    NotifierProvider.family<MovementPeriodController, Period?, String>(
      MovementPeriodController.new,
    );

class MovementPeriodController extends Notifier<Period?> {
  MovementPeriodController(this.productId);

  final String productId;

  @override
  Period? build() => null;

  void select(Period? period) => state = period;
}

final movementsProvider =
    AsyncNotifierProvider.family<
      MovementsController,
      PagedState<StockMovement>,
      String
    >(MovementsController.new);

class MovementsController extends PagedController<StockMovement> {
  MovementsController(this.productId);

  final String productId;

  @override
  void watchInputs() {
    ref.watch(salesRepositoryProvider);
    ref.watch(movementPeriodProvider(productId));
  }

  @override
  Future<ApiPage<StockMovement>> fetch(int page) => ref
      .read(salesRepositoryProvider)
      .movements(
        productId,
        page,
        ref.read(movementPeriodProvider(productId))?.range,
      );
}
