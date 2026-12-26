import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';

import '../common/business_date.dart';
import '../common/money.dart';

/// The twelve kinds behind /erp/transactions, discriminated on `kind`.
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
  transfer('TRANSFER', 'Transfers', 'Account transfer', 'TXN');

  const TxKind(this.wire, this.plural, this.singular, this.prefix);

  /// The value the API uses for `kind`.
  final String wire;
  final String plural;
  final String singular;

  /// Document-number prefix, matching the web workspace.
  final String prefix;

  static TxKind fromWire(String wire) => TxKind.values.firstWhere(
    (k) => k.wire == wire,
    orElse: () => TxKind.expense,
  );

  /// Moves stock rather than money.
  bool get isInventory =>
      this == production || this == adjustment || this == damage;

  /// Carries product lines and a draft/receive lifecycle.
  bool get isBill => this == purchase;

  bool get needsSupplier =>
      this == purchase || this == supplierPayment || this == supplierOpening;
  bool get needsCustomer => this == customerPayment || this == customerOpening;

  /// Opening balances are recorded against the party, not an account.
  bool get isOpening => this == supplierOpening || this == customerOpening;

  /// Takes a single payment account.
  bool get needsAccount => !isInventory && !isOpening && !isBill;

  /// A reason is mandatory server-side for these.
  bool get requiresNotes =>
      this == adjustment || this == damage || this == expense;

  IconData get icon => switch (this) {
    purchase => Icons.inventory_outlined,
    supplierPayment => Icons.price_check_outlined,
    customerPayment => Icons.payments_outlined,
    supplierOpening || customerOpening => Icons.flag_outlined,
    production => Icons.precision_manufacturing_outlined,
    adjustment => Icons.tune,
    damage => Icons.report_gmailerrorred_outlined,
    expense => Icons.receipt_long_outlined,
    contribution => Icons.savings_outlined,
    withdrawal => Icons.account_balance_wallet_outlined,
    transfer => Icons.swap_horiz,
  };
}

/// A product line on a purchase bill.
class TxLine {
  const TxLine({
    required this.productId,
    required this.productName,
    required this.quantity,
    required this.rate,
    required this.total,
  });

  final String productId;
  final String productName;
  final int quantity;
  final Decimal rate;
  final Decimal total;

  factory TxLine.fromJson(Map<String, dynamic> json) => TxLine(
    productId: json['productId'] as String? ?? '',
    productName: json['productName'] as String? ?? '',
    quantity: json['quantity'] as int? ?? 0,
    rate: Money.parse(json['rate'] as String?),
    total: Money.parse(json['total'] as String?),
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
    amount: Money.parse(json['amount'] as String?),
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

  bool get isDraft => state == 'DRAFT';
  bool get isPosted => state == 'POSTED';
  bool get isCancelled => state == 'CANCELLED';
  bool get isReversal => reversesId != null;
  bool get isReversed => reversalId != null;

  /// Can still be cancelled or reversed.
  bool get isReversible => !isCancelled && !isReversed && !isReversal;

  String get reference_ => '${kind.prefix}-$number';

  /// The human-facing status, mirroring the web workspace's wording.
  String get statusLabel {
    if (isReversal) return 'Reversal';
    if (isReversed) return 'Reversed';
    if (isDraft) return 'Draft';
    if (isCancelled) return 'Cancelled';
    if (kind != TxKind.purchase) return 'Posted';
    return switch (paymentStatus) {
      'PAID' => 'Paid',
      'UNPAID' => 'Received',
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
      subtotal: Money.parse(json['subtotal'] as String?),
      discount: Money.parse(json['discount'] as String?),
      charges: Money.parse(json['charges'] as String?),
      amount: Money.parse(json['amount'] as String?),
      reference: json['reference'] as String? ?? '',
      notes: json['notes'] as String? ?? '',
      lines: ((json['lines'] as List?) ?? const [])
          .whereType<Map>()
          .map((row) => TxLine.fromJson(row.cast<String, dynamic>()))
          .toList(),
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
      outstanding: Money.parseNullable(json['outstanding'] as String?),
      paymentStatus: json['status'] as String?,
    );
  }
}
