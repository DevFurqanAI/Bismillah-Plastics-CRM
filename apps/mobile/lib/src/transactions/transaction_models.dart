import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';

import '../common/business_date.dart';
import '../common/money.dart';
import '../materials/material_models.dart';
import 'settlement.dart';

/// The kinds behind /erp/transactions, discriminated on `kind`.
// Singular names match the web's `kindLabels`, and plural names match its
// navigation and page labels, so the same record is called the same thing in
// both apps.
enum TxKind {
  purchase('PURCHASE', 'Purchase bills', 'Purchase bill', 'BILL'),
  supplierPayment(
    'SUPPLIER_PAYMENT',
    'Supplier payments',
    'Supplier payment',
    'VCH',
  ),
  customerPayment(
    'CUSTOMER_PAYMENT',
    'Customer payments',
    'Customer payment',
    'REC',
  ),
  supplierOpening(
    'SUPPLIER_OPENING',
    'Opening payables',
    'Opening payable',
    'TXN',
  ),
  customerOpening(
    'CUSTOMER_OPENING',
    'Opening receivables',
    'Opening receivable',
    'TXN',
  ),
  production('PRODUCTION', 'Production', 'Production', 'TXN'),
  adjustment('ADJUSTMENT', 'Stock adjustments', 'Stock adjustment', 'TXN'),
  damage('DAMAGE', 'Damaged stock', 'Damaged stock', 'TXN'),
  expense('EXPENSE', 'Expenses', 'Expense', 'TXN'),
  contribution(
    'CONTRIBUTION',
    'Owner contributions',
    'Owner contribution',
    'TXN',
  ),
  withdrawal('WITHDRAWAL', 'Owner withdrawals', 'Owner withdrawal', 'TXN'),
  transfer('TRANSFER', 'Transfers', 'Account transfer', 'TXN'),
  saleReturn('SALE_RETURN', 'Sales returns', 'Sales return', 'SRN'),
  purchaseReturn(
    'PURCHASE_RETURN',
    'Purchase returns',
    'Purchase return',
    'PRN',
  ),
  customerRefund(
    'CUSTOMER_REFUND',
    'Customer refunds',
    'Customer refund',
    'RFD',
  ),
  supplierRefund(
    'SUPPLIER_REFUND',
    'Supplier refunds',
    'Supplier refund',
    'RFD',
  ),
  customerOpeningCredit(
    'CUSTOMER_OPENING_CREDIT',
    'Opening customer credits',
    'Opening customer credit',
    'TXN',
  ),
  supplierOpeningAdvance(
    'SUPPLIER_OPENING_ADVANCE',
    'Opening supplier advances',
    'Opening supplier advance',
    'TXN',
  ),
  accountOpeningCorrection(
    'ACCOUNT_OPENING_CORRECTION',
    'Opening balance corrections',
    'Opening balance correction',
    'TXN',
  ),
  recycling('RECYCLING', 'Recycling', 'Recycling', 'TXN'),
  materialAdjustment(
    'MATERIAL_ADJUSTMENT',
    'Material adjustments',
    'Material adjustment',
    'TXN',
  ),
  materialDamage(
    'MATERIAL_DAMAGE',
    'Damaged materials',
    'Material damage',
    'TXN',
  ),
  materialCount('MATERIAL_COUNT', 'Material counts', 'Material count', 'TXN'),

  /// A kind newer than this app. Shown as such, never as something it is not.
  unknown('', 'Other records', 'Record this app does not know', 'TXN');

  const TxKind(this.wire, this.plural, this.singular, this.prefix);

  /// The value the API uses for `kind`.
  final String wire;
  final String plural;
  final String singular;

  /// Document-number prefix, matching the web workspace.
  final String prefix;

  static final known = [
    for (final kind in values)
      if (kind != unknown) kind,
  ];
  static TxKind fromWire(String wire) =>
      known.firstWhere((k) => k.wire == wire, orElse: () => unknown);

  /// Moves stock rather than money.
  bool get isInventory =>
      this == production || this == adjustment || this == damage || isMaterial;

  /// Moves materials alone, with no finished product on it.
  bool get isMaterial => this == recycling || isCorrection;
  bool get isCorrection =>
      this == materialAdjustment ||
      this == materialDamage ||
      this == materialCount;

  /// Made from the document or credit it belongs to, never on its own.
  bool get isDerived => isReturn || isRefund || this == unknown;
  bool get isReturn => this == saleReturn || this == purchaseReturn;
  bool get isRefund => this == customerRefund || this == supplierRefund;

  /// Carries material and service lines and a draft/receive lifecycle.
  bool get isBill => this == purchase;

  bool get needsSupplier =>
      this == purchase ||
      this == supplierPayment ||
      this == supplierOpening ||
      this == supplierOpeningAdvance;
  bool get needsCustomer =>
      this == customerPayment ||
      this == customerOpening ||
      this == customerOpeningCredit;

  /// Opening balances are recorded against the party, not an account.
  bool get isOpening =>
      this == supplierOpening ||
      this == customerOpening ||
      this == customerOpeningCredit ||
      this == supplierOpeningAdvance;

  /// Takes a single payment account.
  bool get needsAccount => !isInventory && !isOpening && !isBill && !isDerived;

  /// A reason is mandatory server-side for these.
  bool get requiresNotes =>
      this == adjustment ||
      this == damage ||
      this == materialAdjustment ||
      this == materialDamage ||
      this == expense ||
      this == accountOpeningCorrection;

  IconData get icon => switch (this) {
    purchase => Icons.inventory_outlined,
    supplierPayment => Icons.price_check_outlined,
    customerPayment => Icons.payments_outlined,
    supplierOpening ||
    customerOpening ||
    customerOpeningCredit ||
    supplierOpeningAdvance ||
    accountOpeningCorrection => Icons.flag_outlined,
    unknown => Icons.help_outline,
    saleReturn || purchaseReturn => Icons.assignment_return_outlined,
    customerRefund || supplierRefund => Icons.currency_exchange,
    production => Icons.precision_manufacturing_outlined,
    recycling => Icons.recycling,
    materialCount => Icons.fact_check_outlined,
    adjustment || materialAdjustment => Icons.tune,
    damage || materialDamage => Icons.report_gmailerrorred_outlined,
    expense => Icons.receipt_long_outlined,
    contribution => Icons.savings_outlined,
    withdrawal => Icons.account_balance_wallet_outlined,
    transfer => Icons.swap_horiz,
  };
}

/// A finished product. On bills, only those from before materials.
class TxLine {
  const TxLine({
    required this.id,
    required this.returned,
    required this.damaged,
    required this.unitCost,
    this.costs = const [],
    required this.productId,
    required this.productName,
    required this.quantity,
    required this.rate,
    required this.total,
  });

  final String id;
  final String productId;
  final String productName;
  final int quantity;

  /// How many have been sent back in returns that still stand.
  final int returned;

  /// On a sales return, how many came back unsaleable.
  final int damaged;

  /// Standard cost when this was recorded. Null means unknown, not zero.
  final Decimal? unitCost;

  /// Costs supplied later for damage recorded without one. The last counts.
  final List<SuppliedCost> costs;
  final Decimal rate;
  final Decimal total;

  factory TxLine.fromJson(Map<String, dynamic> json) => TxLine(
    id: json['id'] as String? ?? '',
    returned: json['returned'] as int? ?? 0,
    damaged: json['damagedQuantity'] as int? ?? 0,
    unitCost: Money.parseNullable(json['unitCost']),
    costs: parseList(json['costCorrections'], SuppliedCost.fromJson),
    productId: json['productId'] as String? ?? '',
    productName: json['productName'] as String? ?? '',
    quantity: wholeNumber(json['quantity']),
    rate: Money.parse(json['rate']),
    total: Money.parse(json['total']),
  );
}

class SuppliedCost {
  const SuppliedCost(this.cost, this.reason, this.date);

  final Decimal cost;
  final String reason;
  final String date;

  factory SuppliedCost.fromJson(Map<String, dynamic> json) => SuppliedCost(
    Money.parse(json['correctedCost']),
    json['reason'] as String? ?? '',
    BusinessDate.parse(json['date'] as String?),
  );
}

/// A payment posted against a purchase bill.
class TxPayment {
  const TxPayment({
    required this.id,
    required this.number,
    required this.amount,
    required this.date,
    required this.isReversal,
  });

  final String id;
  final int number;
  final Decimal amount;
  final String date;

  /// A reversal entry rather than a payment.
  final bool isReversal;

  factory TxPayment.fromJson(Map<String, dynamic> json) => TxPayment(
    id: json['id'] as String? ?? '',
    number: json['number'] as int? ?? 0,
    amount: Money.parse(json['amount']),
    date: BusinessDate.parse(json['date'] as String?),
    isReversal: json['reversesId'] != null,
  );
}

class Transaction {
  const Transaction({
    required this.id,
    required this.number,
    required this.kind,
    required this.state,
    required this.date,
    required this.partyName,
    required this.subtotal,
    required this.discount,
    required this.charges,
    required this.amount,
    required this.reference,
    required this.notes,
    required this.lines,
    this.supplies = const [],
    required this.payments,
    required this.reversesId,
    required this.reversalId,
    required this.reversalNumber,
    required this.supplierId,
    required this.customerId,
    required this.billId,
    required this.categoryName,
    required this.employeeName,
    required this.incomingName,
    required this.outgoingName,
    required this.outstanding,
    required this.paymentStatus,
    this.available,
    this.acceptsReturn = false,
    this.fullyReturned = false,
    this.serverReversible,
    this.issuedAs,
    this.invoice,
    this.source,
    this.allocations = const [],
    this.settlements = const [],
    this.refunds = const [],
    this.returns = const [],
  });

  final String id;
  final int number;
  final TxKind kind;

  /// 'DRAFT' | 'POSTED' | 'CANCELLED'
  final String state;
  final String date;
  final String partyName;
  final Decimal subtotal;
  final Decimal discount;
  final Decimal charges;
  final Decimal amount;
  final String reference;
  final String notes;
  final List<TxLine> lines;

  /// Materials bought, used, made or corrected, and services on a bill.
  final List<SupplyLine> supplies;
  final List<TxPayment> payments;

  /// Set when this row *is* a reversal of another transaction.
  final String? reversesId;

  /// Set when this row *has been* reversed.
  final String? reversalId;
  final int? reversalNumber;

  final String? supplierId;
  final String? customerId;
  final String? billId;
  final String? categoryName;
  final String? employeeName;
  final String? incomingName;
  final String? outgoingName;

  /// Server-computed for purchase bills; null for other kinds.
  final Decimal? outstanding;

  /// 'PAID' | 'PARTIALLY_PAID' | 'UNPAID', purchase bills only.
  final String? paymentStatus;

  /// What is left of a payment or credit to allocate or refund. Null for kinds
  /// that carry no credit.
  final Decimal? available;
  final bool acceptsReturn;
  final bool fullyReturned;

  /// The server's word on whether it can be reversed now, when it sent one.
  final bool? serverReversible;
  final IssuedAs? issuedAs;

  /// The invoice a sales return came from.
  final LinkedRecord? invoice;

  /// The bill a purchase return came from, or the credit a refund was paid from.
  final LinkedRecord? source;
  final List<Allocation> allocations;
  final List<Allocation> settlements;
  final List<ChildRecord> refunds;
  final List<ChildRecord> returns;

  bool get hasAvailable => (available ?? Decimal.zero) > Decimal.zero;

  /// Damage recorded without a cost, whose loss is therefore unknown.
  bool get missesCost =>
      kind == TxKind.damage &&
      !isReversal &&
      lines.isNotEmpty &&
      lines.first.unitCost == null;

  bool get isDraft => state == 'DRAFT';
  bool get isPosted => state == 'POSTED';
  bool get isCancelled => state == 'CANCELLED';
  bool get isReversal => reversesId != null;
  bool get isReversed => reversalId != null;

  /// Can still be cancelled or reversed.
  bool get isReversible => !isCancelled && !isReversed && !isReversal;

  /// A received bill that still stands and is still owed on.
  bool get isOpenBill =>
      kind.isBill &&
      isPosted &&
      isReversible &&
      (outstanding ?? Decimal.zero) > Decimal.zero;

  String get reference_ => '${kind.prefix}-$number';

  /// Money moved between accounts has no party, category or product, so the
  /// accounts are what tells one from another.
  String get accounts => [?outgoingName, ?incomingName].join(' → ');

  /// What it is about: the products, or else the materials and services.
  String get items => lines.isNotEmpty
      ? lines.map((line) => line.productName).join(', ')
      : supplies.map((line) => line.description).join(', ');

  /// How much stock it moved. Each quantity keeps its own unit; they are
  /// listed, never added up.
  String get stockMoved => kind.isMaterial
      ? supplies
            .map(
              (line) => measure(
                kind == TxKind.materialCount
                    ? line.countedQuantity
                    : line.quantity,
                line.unit,
              ),
            )
            .join(' → ')
      : '${lines.firstOrNull?.quantity ?? 0}';

  /// What production used, such as "Dana 12.5 kg, Blue 0.25 kg".
  String get used => supplies.isEmpty
      ? 'Not recorded'
      : supplies.map((line) => '${line.description} ${line.size}').join(', ');

  /// What to call this in a list. Never blank.
  String get title => [
    partyName,
    categoryName ?? '',
    items,
    accounts,
    kind.singular,
  ].firstWhere((name) => name.isNotEmpty);

  /// The human-facing status, mirroring the web workspace's wording.
  String get statusLabel {
    if (isReversal) return 'Reversal';
    if (isReversed) return 'Reversed';
    if (isDraft) return 'Draft';
    if (isCancelled) return 'Cancelled';
    if (kind != TxKind.purchase) return 'Posted';
    if (fullyReturned) return 'Returned';
    return switch (paymentStatus) {
      'PAID' => settlements.any((row) => row.isActive) ? 'Settled' : 'Paid',
      'UNPAID' => 'Unpaid',
      _ => 'Partially paid',
    };
  }

  factory Transaction.fromJson(Map<String, dynamic> json) {
    String? nameOf(String key) =>
        (json[key] as Map?)?.cast<String, dynamic>()['name'] as String?;
    final reversal = (json['reversal'] as Map?)?.cast<String, dynamic>();

    return Transaction(
      id: json['id'] as String? ?? '',
      number: json['number'] as int? ?? 0,
      kind: TxKind.fromWire(json['kind'] as String? ?? ''),
      state: json['state'] as String? ?? 'POSTED',
      date: BusinessDate.parse(json['date'] as String?),
      partyName: json['partyName'] as String? ?? '',
      subtotal: Money.parse(json['subtotal']),
      discount: Money.parse(json['discount']),
      charges: Money.parse(json['charges']),
      amount: Money.parse(json['amount']),
      reference: json['reference'] as String? ?? '',
      notes: json['notes'] as String? ?? '',
      lines: ((json['lines'] as List?) ?? const [])
          .whereType<Map>()
          .map((row) => TxLine.fromJson(row.cast<String, dynamic>()))
          .toList(),
      supplies: parseList(json['supplies'], SupplyLine.fromJson),
      payments: ((json['payments'] as List?) ?? const [])
          .whereType<Map>()
          .map((row) => TxPayment.fromJson(row.cast<String, dynamic>()))
          .toList(),
      reversesId: json['reversesId'] as String?,
      reversalId: reversal?['id'] as String?,
      reversalNumber: reversal?['number'] as int?,
      supplierId: json['supplierId'] as String?,
      customerId: json['customerId'] as String?,
      billId: json['billId'] as String?,
      categoryName: nameOf('category'),
      employeeName: nameOf('employee'),
      incomingName: nameOf('incoming'),
      outgoingName: nameOf('outgoing'),
      outstanding: Money.parseNullable(json['outstanding']),
      paymentStatus: json['status'] as String?,
      available: Money.parseNullable(json['available']),
      acceptsReturn: json['acceptsReturn'] as bool? ?? false,
      fullyReturned: json['returnStatus'] == 'FULL',
      serverReversible: json['reversible'] as bool?,
      issuedAs: IssuedAs.maybe(json['issuedAs']),
      invoice: LinkedRecord.maybe(json['invoice']),
      source: LinkedRecord.maybe(json['source']),
      allocations: parseList(json['allocations'], Allocation.fromJson),
      settlements: parseList(json['settlements'], Allocation.fromJson),
      refunds: parseList(json['refunds'], ChildRecord.fromJson),
      returns: parseList(json['returns'], ChildRecord.fromJson),
    );
  }
}
