import 'package:decimal/decimal.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/business_date.dart';
import '../common/money.dart';
import '../common/paged_controller.dart';
import '../common/paged_query.dart';
import '../materials/material_models.dart';
import '../sales/sales_repository.dart';
import 'transaction_models.dart';

List<T> parseList<T>(Object? raw, T Function(Map<String, dynamic>) parse) =>
    ((raw as List?) ?? const [])
        .whereType<Map>()
        .map((row) => parse(row.cast<String, dynamic>()))
        .toList();

/// Another document named on this one.
class LinkedRecord {
  const LinkedRecord(this.id, this.number, this.kind);

  final String id;
  final int number;

  /// 'INVOICE' for a sales invoice, otherwise a transaction kind.
  final String kind;

  bool get isInvoice => kind == 'INVOICE';
  String get reference =>
      '${isInvoice ? 'INV' : TxKind.fromWire(kind).prefix}-$number';
  String get label =>
      isInvoice ? 'Sales invoice' : TxKind.fromWire(kind).singular;
  String get route => isInvoice ? '/invoices/$id' : '/transactions/detail/$id';

  factory LinkedRecord.fromJson(Map<String, dynamic> json) => LinkedRecord(
    json['id'] as String? ?? '',
    json['number'] as int? ?? 0,
    json['kind'] as String? ?? 'INVOICE',
  );
  static LinkedRecord? maybe(Object? raw) =>
      raw is Map ? LinkedRecord.fromJson(raw.cast<String, dynamic>()) : null;
}

/// Part of a payment or credit matched to one document. It moves no money.
class Allocation {
  const Allocation({
    required this.id,
    required this.amount,
    required this.date,
    required this.releasedOn,
    required this.source,
    required this.target,
  });

  final String id;
  final Decimal amount;
  final String date;

  /// Set once it has been removed. Only allocations without it count.
  final String? releasedOn;
  final LinkedRecord source;
  final LinkedRecord target;

  bool get isActive => releasedOn == null;

  factory Allocation.fromJson(Map<String, dynamic> json) => Allocation(
    id: json['id'] as String,
    amount: Money.parse(json['amount']),
    date: BusinessDate.parse(json['date'] as String?),
    releasedOn: json['releasedOn'] == null
        ? null
        : BusinessDate.parse(json['releasedOn'] as String?),
    source: LinkedRecord.maybe(json['source'])!,
    target: LinkedRecord.maybe(json['target'])!,
  );
}

/// A return or refund made from a document.
class ChildRecord {
  const ChildRecord(
    this.id,
    this.number,
    this.amount,
    this.date,
    this.reversed,
  );

  final String id;
  final int number;
  final Decimal amount;
  final String date;
  final bool reversed;

  factory ChildRecord.fromJson(Map<String, dynamic> json) => ChildRecord(
    json['id'] as String,
    json['number'] as int? ?? 0,
    Money.parse(json['amount']),
    BusinessDate.parse(json['date'] as String?),
    json['reversed'] as bool? ?? false,
  );
}

/// Business and party details as they were when a document was posted.
class IssuedAs {
  const IssuedAs(this.business, this.party, [this.footer = '']);

  final String business;
  final String party;

  /// Printed at the foot of a document.
  final String footer;

  static String _lines(Object? raw) {
    final json = raw is Map ? raw : const {};
    return [
      for (final key in ['name', 'address', 'city', 'phone', 'email'])
        if ('${json[key] ?? ''}'.isNotEmpty) '${json[key]}',
    ].join('\n');
  }

  static IssuedAs? maybe(Object? raw) {
    if (raw is! Map) return null;
    final business = raw['business'];
    return IssuedAs(
      _lines(business),
      _lines(raw['party']),
      business is Map ? '${business['footer'] ?? ''}' : '',
    );
  }

  /// Today's business details, for what was not issued with its own.
  factory IssuedAs.fromSettings(Map<String, dynamic> settings) =>
      IssuedAs(_lines(settings), '', '${settings['invoiceFooter'] ?? ''}');
}

/// A line of an invoice or bill that goods can come back from.
class ReturnableLine {
  const ReturnableLine(this.id, this.name, this.left, this.rate, [this.unit]);

  final String id;
  final String name;
  final Decimal left;
  final Decimal rate;

  /// Set for materials, which go back by weight. Products go back whole.
  final MaterialUnit? unit;

  /// The quantity as the API takes it: exact text for a material.
  Object send(Decimal quantity) =>
      unit == null ? quantity.toBigInt().toInt() : '$quantity';
}

/// What a return is worth, as the server works it out.
class ReturnQuote {
  const ReturnQuote(this.amount, this.applied, this.excess);

  final Decimal amount;

  /// Taken off what the document still has outstanding.
  final Decimal applied;

  /// The rest, kept as credit unless refunded.
  final Decimal excess;

  factory ReturnQuote.fromJson(Map<String, dynamic> json) => ReturnQuote(
    Money.parse(json['amount']),
    Money.parse(json['appliedToBalance']),
    Money.parse(json['excess']),
  );
}

/// A document with something outstanding, or a credit with something left.
class OpenItem {
  const OpenItem(this.record, this.date, this.amount, this.remaining);

  final LinkedRecord record;
  final String date;
  final Decimal amount;
  final Decimal remaining;

  factory OpenItem.fromJson(Map<String, dynamic> json) => OpenItem(
    LinkedRecord.fromJson(json),
    BusinessDate.parse(json['date'] as String?),
    Money.parse(json['amount']),
    Money.parse(json['remaining']),
  );
}

enum OpenSide { documents, credits }

typedef OpenItemsKey = ({LedgerScope scope, String id, OpenSide side});

/// The totals behind a party's balance: `balance = owed - unallocated`.
typedef OpenTotals = ({Decimal owed, Decimal unallocated});

class SettlementRepository {
  const SettlementRepository(this._client);

  final ApiClient _client;

  Future<(ApiPage<OpenItem>, OpenTotals)> openItems(
    OpenItemsKey key,
    int page,
  ) async {
    final body = await _client.get(
      '/erp/open-items/${key.scope.path}/${key.id}',
      query: {'side': key.side.name, 'page': '$page', 'pageSize': '20'},
    );
    final meta = (body['meta'] as Map).cast<String, dynamic>();
    return (
      ApiPage(
        data: parseList(body['data'], OpenItem.fromJson),
        page: meta['page'] as int,
        pageSize: meta['pageSize'] as int,
        total: meta['total'] as int,
        totalPages: meta['totalPages'] as int,
      ),
      (
        owed: Money.parse(body['owed']),
        unallocated: Money.parse(body['unallocated']),
      ),
    );
  }

  /// Prices a return without recording anything.
  Future<ReturnQuote> quote(String path, Map<String, Object> lines) async {
    final body = await _client.post(
      '$path/return-quote',
      body: {
        'lines': [
          for (final MapEntry(:key, :value) in lines.entries)
            {'lineId': key, 'quantity': value},
        ],
      },
    );
    return ReturnQuote.fromJson((body['data'] as Map).cast<String, dynamic>());
  }
}

final settlementRepositoryProvider = Provider<SettlementRepository>(
  (ref) => SettlementRepository(ref.watch(accountClientProvider).client),
);

final openItemsProvider =
    AsyncNotifierProvider.family<
      OpenItemsController,
      PagedState<OpenItem>,
      OpenItemsKey
    >(OpenItemsController.new);

class OpenItemsController extends PagedController<OpenItem> {
  OpenItemsController(this.key);

  final OpenItemsKey key;

  /// Repeated on every page of one party's items.
  OpenTotals? totals;

  @override
  void watchInputs() => ref.watch(settlementRepositoryProvider);

  @override
  Future<ApiPage<OpenItem>> fetch(int page) async {
    final (items, sums) = await ref
        .read(settlementRepositoryProvider)
        .openItems(key, page);
    totals = sums;
    return items;
  }
}
