import 'package:decimal/decimal.dart';

import '../common/business_date.dart';
import '../common/money.dart';

class InvoiceLine {
  const InvoiceLine({
    required this.productId,
    required this.productName,
    required this.quantity,
    required this.rate,
    required this.total,
    required this.unitCost,
  });

  final String productId;
  final String productName;
  final int quantity;
  final Decimal rate;
  final Decimal total;

  /// The standard cost captured when the invoice was issued. Null means the
  /// product had no cost recorded, which is why profit may be unavailable.
  final Decimal? unitCost;

  factory InvoiceLine.fromJson(Map<String, dynamic> json) => InvoiceLine(
    productId: json['productId'] as String? ?? '',
    productName: json['productName'] as String? ?? '',
    quantity: json['quantity'] as int? ?? 0,
    rate: Money.parse(json['rate'] as String?),
    total: Money.parse(json['total'] as String?),
    unitCost: Money.parseNullable(json['unitCost'] as String?),
  );
}

class Receipt {
  const Receipt({
    required this.id,
    required this.number,
    required this.invoiceId,
    required this.date,
    required this.amount,
    required this.method,
    required this.accountName,
    required this.reference,
    required this.notes,
    required this.reversedOn,
    required this.customerName,
    required this.invoiceNumber,
  });

  final String id;
  final int number;
  final String invoiceId;
  final String date;
  final Decimal amount;

  /// 'CASH' or 'BANK', taken from the account at the time of payment.
  final String method;
  final String? accountName;
  final String reference;
  final String notes;

  /// Set once the receipt has been reversed.
  final String? reversedOn;
  final String? customerName;
  final int? invoiceNumber;

  bool get isReversed => reversedOn != null;
  String get reference_ => 'REC-$number';

  factory Receipt.fromJson(Map<String, dynamic> json) {
    final invoice = (json['invoice'] as Map?)?.cast<String, dynamic>();
    return Receipt(
      id: json['id'] as String? ?? '',
      number: json['number'] as int? ?? 0,
      invoiceId: json['invoiceId'] as String? ?? '',
      date: BusinessDate.parse(json['date'] as String?),
      amount: Money.parse(json['amount'] as String?),
      method: json['method'] as String? ?? '',
      accountName:
          (json['account'] as Map?)?.cast<String, dynamic>()['name'] as String?,
      reference: json['reference'] as String? ?? '',
      notes: json['notes'] as String? ?? '',
      reversedOn: json['reversedOn'] == null
          ? null
          : BusinessDate.parse(json['reversedOn'] as String?),
      customerName: invoice?['customerName'] as String?,
      invoiceNumber: invoice?['number'] as int?,
    );
  }
}

class Invoice {
  const Invoice({
    required this.id,
    required this.number,
    required this.customerId,
    required this.customerName,
    required this.date,
    required this.state,
    required this.subtotal,
    required this.discount,
    required this.charges,
    required this.total,
    required this.received,
    required this.notes,
    required this.lines,
    required this.receipts,
    required this.reversesId,
    required this.reversalId,
    required this.reversalNumber,
  });

  final String id;
  final int number;
  final String customerId;
  final String customerName;
  final String date;

  /// 'DRAFT' | 'POSTED' | 'CANCELLED'
  final String state;
  final Decimal subtotal;
  final Decimal discount;
  final Decimal charges;
  final Decimal total;
  final Decimal received;
  final String notes;
  final List<InvoiceLine> lines;
  final List<Receipt> receipts;

  /// Set when this invoice *is* the reversal of another.
  final String? reversesId;

  /// Set when this invoice *has been* reversed.
  final String? reversalId;
  final int? reversalNumber;

  bool get isDraft => state == 'DRAFT';
  bool get isPosted => state == 'POSTED';

  /// A draft cancelled in place. A posted invoice is never flipped to
  /// CANCELLED — it gains a linked reversal instead.
  bool get isCancelledDraft => state == 'CANCELLED';
  bool get isReversal => reversesId != null;
  bool get isReversed => reversalId != null;

  Decimal get outstanding => total - received;

  /// Can still accept a payment.
  bool get acceptsPayment =>
      isPosted && !isReversed && !isReversal && outstanding > Decimal.zero;

  /// Can still be cancelled or reversed.
  bool get isReversible => !isCancelledDraft && !isReversed && !isReversal;

  String get reference_ => 'INV-$number';

  String get statusLabel {
    if (isReversal) return 'Reversal';
    if (isReversed) return 'Cancelled';
    if (isDraft) return 'Draft';
    if (isCancelledDraft) return 'Cancelled';
    if (received == total) return 'Paid';
    return received > Decimal.zero ? 'Partially paid' : 'Issued';
  }

  factory Invoice.fromJson(Map<String, dynamic> json) {
    final reversal = (json['reversal'] as Map?)?.cast<String, dynamic>();
    return Invoice(
      id: json['id'] as String? ?? '',
      number: json['number'] as int? ?? 0,
      customerId: json['customerId'] as String? ?? '',
      customerName: json['customerName'] as String? ?? '',
      date: BusinessDate.parse(json['date'] as String?),
      state: json['state'] as String? ?? 'POSTED',
      subtotal: Money.parse(json['subtotal'] as String?),
      discount: Money.parse(json['discount'] as String?),
      charges: Money.parse(json['charges'] as String?),
      total: Money.parse(json['total'] as String?),
      received: Money.parse(json['received'] as String?),
      notes: json['notes'] as String? ?? '',
      lines: ((json['lines'] as List?) ?? const [])
          .whereType<Map>()
          .map((row) => InvoiceLine.fromJson(row.cast<String, dynamic>()))
          .toList(),
      receipts: ((json['receipts'] as List?) ?? const [])
          .whereType<Map>()
          .map((row) => Receipt.fromJson(row.cast<String, dynamic>()))
          .toList(),
      reversesId: json['reversesId'] as String?,
      reversalId: reversal?['id'] as String?,
      reversalNumber: reversal?['number'] as int?,
    );
  }
}

/// One row of a customer, supplier or account ledger.
class LedgerEntry {
  const LedgerEntry({
    required this.id,
    required this.date,
    required this.kind,
    required this.reference,
    required this.notes,
    required this.amount,
    required this.balance,
  });

  final String id;
  final String date;
  final String kind;
  final String reference;
  final String notes;

  /// Signed: positive increases the balance, negative reduces it.
  final Decimal amount;

  /// Running balance after this entry.
  final Decimal balance;

  factory LedgerEntry.fromJson(Map<String, dynamic> json) => LedgerEntry(
    id: json['id'] as String? ?? '',
    date: BusinessDate.parse(json['date'] as String?),
    kind: json['kind'] as String? ?? '',
    reference: json['reference'] as String? ?? '',
    notes: json['notes'] as String? ?? '',
    amount: Money.parse(json['amount'] as String?),
    balance: Money.parse(json['balance'] as String?),
  );
}

/// A ledger page plus its party name and opening/closing balances.
class Ledger {
  const Ledger({
    required this.name,
    required this.opening,
    required this.balance,
    required this.entries,
    required this.total,
    required this.page,
    required this.totalPages,
  });

  final String name;
  final Decimal opening;
  final Decimal balance;
  final List<LedgerEntry> entries;
  final int total;
  final int page;
  final int totalPages;

  factory Ledger.fromJson(Map<String, dynamic> json) {
    final meta = (json['meta'] as Map?)?.cast<String, dynamic>() ?? const {};
    return Ledger(
      name: json['name'] as String? ?? '',
      opening: Money.parse(json['opening'] as String?),
      balance: Money.parse(json['balance'] as String?),
      entries: ((json['data'] as List?) ?? const [])
          .whereType<Map>()
          .map((row) => LedgerEntry.fromJson(row.cast<String, dynamic>()))
          .toList(),
      total: meta['total'] as int? ?? 0,
      page: meta['page'] as int? ?? 1,
      totalPages: meta['totalPages'] as int? ?? 1,
    );
  }
}

/// Product stock level, from /finished-stock.
class StockLevel {
  const StockLevel({
    required this.id,
    required this.name,
    required this.isActive,
    required this.quantity,
    required this.lowStockThreshold,
  });

  final String id;
  final String name;
  final bool isActive;
  final int quantity;
  final int? lowStockThreshold;

  bool get isLow => lowStockThreshold != null && quantity <= lowStockThreshold!;

  factory StockLevel.fromJson(Map<String, dynamic> json) => StockLevel(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    isActive: json['isActive'] as bool? ?? true,
    // Absent until the product has had any movement.
    quantity:
        (json['stock'] as Map?)?.cast<String, dynamic>()['quantity'] as int? ??
        0,
    lowStockThreshold: json['lowStockThreshold'] as int?,
  );
}

class StockMovement {
  const StockMovement({
    required this.id,
    required this.date,
    required this.kind,
    required this.quantity,
    required this.notes,
  });

  final String id;
  final String date;

  /// OPENING, PURCHASE, SALE, SALE_RETURN, PRODUCTION, ADJUSTMENT, DAMAGE,
  /// REVERSAL.
  final String kind;

  /// Signed: negative removes stock.
  final int quantity;
  final String notes;

  factory StockMovement.fromJson(Map<String, dynamic> json) => StockMovement(
    id: json['id'] as String? ?? '',
    date: BusinessDate.parse(json['date'] as String?),
    kind: json['kind'] as String? ?? '',
    quantity: json['quantity'] as int? ?? 0,
    notes: json['notes'] as String? ?? '',
  );
}
