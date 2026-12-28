import 'package:decimal/decimal.dart';

import '../common/business_date.dart';
import '../common/money.dart';
import '../masters/master_models.dart';
import '../transactions/settlement.dart';

class InvoiceLine {
  const InvoiceLine({
    required this.id,
    required this.returned,
    required this.productId,
    required this.productName,
    required this.quantity,
    required this.rate,
    required this.total,
    required this.unitCost,
    this.cansPerBundle,
  });

  final String id;
  final String productId;
  final String productName;
  final int quantity;

  /// How many have come back in returns that still stand.
  final int returned;
  final Decimal rate;
  final Decimal total;

  /// The standard cost captured when the invoice was issued. Null means the
  /// product had no cost recorded, which is why profit may be unavailable.
  final Decimal? unitCost;

  /// Set only on lines from before sales moved to single units, where
  /// [quantity] counts bundles of this many.
  final int? cansPerBundle;

  String get quantityLabel => cansPerBundle == null
      ? '$quantity'
      : '$quantity bundles of $cansPerBundle';

  factory InvoiceLine.fromJson(Map<String, dynamic> json) => InvoiceLine(
    id: json['id'] as String? ?? '',
    returned: json['returned'] as int? ?? 0,
    productId: json['productId'] as String? ?? '',
    productName: json['productName'] as String? ?? '',
    quantity: wholeNumber(json['quantity']),
    rate: Money.parse(json['rate']),
    total: Money.parse(json['total']),
    unitCost: Money.parseNullable(json['unitCost']),
    cansPerBundle: json['cansPerBundle'] as int?,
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
    this.reversalReason = '',
    this.issuedAs,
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
  final String reversalReason;
  final IssuedAs? issuedAs;

  bool get isReversed => reversedOn != null;
  String get reference_ => 'REC-$number';

  /// Receipts from before payment accounts existed name only a method.
  String get accountLabel =>
      accountName ?? '${method == 'BANK' ? 'Bank' : 'Cash'} (no account)';

  factory Receipt.fromJson(Map<String, dynamic> json) {
    final invoice = (json['invoice'] as Map?)?.cast<String, dynamic>();
    return Receipt(
      id: json['id'] as String? ?? '',
      number: json['number'] as int? ?? 0,
      invoiceId: json['invoiceId'] as String? ?? '',
      date: BusinessDate.parse(json['date'] as String?),
      amount: Money.parse(json['amount']),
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
      reversalReason: json['reversalReason'] as String? ?? '',
      issuedAs: IssuedAs.maybe(json['issuedAs']),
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
    required this.credited,
    required this.notes,
    required this.lines,
    required this.receipts,
    required this.reversesId,
    required this.reversalId,
    required this.reversalNumber,
    this.acceptsReturn = false,
    this.fullyReturned = false,
    this.returns = const [],
    this.allocations = const [],
    this.issuedAs,
    this.cancellationReason = '',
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

  /// Settled by payments on account, credits and returns, not by a receipt.
  final Decimal credited;
  final String notes;
  final List<InvoiceLine> lines;
  final List<Receipt> receipts;

  /// Set when this invoice *is* the reversal of another.
  final String? reversesId;

  /// Set when this invoice *has been* reversed.
  final String? reversalId;
  final int? reversalNumber;

  final bool acceptsReturn;
  final bool fullyReturned;
  final List<ChildRecord> returns;
  final List<Allocation> allocations;
  final IssuedAs? issuedAs;
  final String cancellationReason;

  bool get isDraft => state == 'DRAFT';
  bool get isPosted => state == 'POSTED';

  /// A draft cancelled in place. A posted invoice is never flipped to
  /// CANCELLED — it gains a linked reversal instead.
  bool get isCancelledDraft => state == 'CANCELLED';
  bool get isReversal => reversesId != null;
  bool get isReversed => reversalId != null;

  /// Issued and still standing: the only invoices that can be owed on.
  bool get isLive => isPosted && !isReversed && !isReversal;

  /// What can still be collected. A reversal and the invoice it reverses are
  /// settled by each other, so neither has anything left to pay.
  Decimal get outstanding =>
      isLive ? total - received - credited : Decimal.zero;

  /// Can still accept a payment.
  bool get acceptsPayment => outstanding > Decimal.zero;

  /// Can still be cancelled or reversed, once any payments are reversed.
  bool get isReversible => !isCancelledDraft && !isReversed && !isReversal;

  String get reference_ => 'INV-$number';

  String get statusLabel {
    if (isReversal) return 'Reversal';
    if (isReversed) return 'Reversed';
    if (isDraft) return 'Draft';
    if (isCancelledDraft) return 'Cancelled';
    if (fullyReturned) return 'Returned';
    if (outstanding <= Decimal.zero) {
      return credited > Decimal.zero ? 'Settled' : 'Paid';
    }
    return outstanding < total ? 'Partially paid' : 'Unpaid';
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
      // Invoices from before discounts existed carry no subtotal.
      subtotal: Money.parse(json['subtotal'] ?? json['total']),
      discount: Money.parse(json['discount']),
      charges: Money.parse(json['charges']),
      total: Money.parse(json['total']),
      received: Money.parse(json['received']),
      // Absent only from a server older than allocations, which has none.
      credited: Money.parseNullable(json['credited']) ?? Decimal.zero,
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
      acceptsReturn: json['acceptsReturn'] as bool? ?? false,
      fullyReturned: json['returnStatus'] == 'FULL',
      returns: parseList(json['returns'], ChildRecord.fromJson),
      allocations: parseList(json['allocations'], Allocation.fromJson),
      cancellationReason: json['cancellationReason'] as String? ?? '',
      issuedAs: IssuedAs.maybe(json['issuedAs']),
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

  /// The document behind this entry. An account's own opening has none.
  String? get sourceRoute => switch (kind) {
    'OPENING' => null,
    'INVOICE' => '/invoices/$id',
    'CUSTOMER_RECEIPT' || 'RECEIPT_REVERSAL' => '/receipts/$id',
    _ => '/transactions/detail/$id',
  };

  factory LedgerEntry.fromJson(Map<String, dynamic> json) => LedgerEntry(
    id: json['id'] as String? ?? '',
    date: BusinessDate.parse(json['date'] as String?),
    kind: json['kind'] as String? ?? '',
    reference: json['reference'] as String? ?? '',
    notes: json['notes'] as String? ?? '',
    amount: Money.parse(json['amount']),
    balance: Money.parse(json['balance']),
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
      opening: Money.parse(json['opening']),
      balance: Money.parse(json['balance']),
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
    this.size = '',
    this.variant,
    required this.isActive,
    required this.quantity,
    required this.lowStockThreshold,
  });

  final String id;
  final String name;
  final String size;
  final ProductVariant? variant;
  final bool isActive;
  final int quantity;
  final int? lowStockThreshold;

  bool get isLow => lowStockThreshold != null && quantity <= lowStockThreshold!;

  factory StockLevel.fromJson(Map<String, dynamic> json) => StockLevel(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    size: json['size'] as String? ?? '',
    variant: ProductVariant.fromWire(json['variant']),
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
    this.cansPerBundle,
    this.invoiceId,
    this.transactionId,
    this.actorName,
  });

  final String id;
  final String date;

  /// OPENING, PURCHASE, SALE, SALE_RETURN, PRODUCTION, ADJUSTMENT, DAMAGE,
  /// REVERSAL.
  final String kind;

  /// Signed: negative removes stock.
  final int quantity;
  final String notes;

  /// Set when [quantity] counts bundles, on movements from before the change.
  final int? cansPerBundle;

  /// The document that moved the stock, when there is one.
  final String? invoiceId;
  final String? transactionId;
  final String? actorName;

  String? get sourceRoute => invoiceId != null
      ? '/invoices/$invoiceId'
      : transactionId != null
      ? '/transactions/detail/$transactionId'
      : null;

  factory StockMovement.fromJson(Map<String, dynamic> json) => StockMovement(
    id: json['id'] as String? ?? '',
    date: BusinessDate.parse(json['date'] as String?),
    kind: json['kind'] as String? ?? '',
    quantity: wholeNumber(json['quantity']),
    notes: json['notes'] as String? ?? '',
    cansPerBundle: json['cansPerBundle'] as int?,
    invoiceId: json['invoiceId'] as String?,
    transactionId: json['transactionId'] as String?,
    actorName: json['actorName'] as String?,
  );
}

/// A rate agreed with one customer for one product.
class CustomerPrice {
  const CustomerPrice({
    required this.productId,
    required this.productName,
    this.about = '',
    required this.rate,
    required this.revision,
  });

  final String productId;
  final String productName;

  /// Its size and which dana it is made from, which tell apart two products
  /// of one name.
  final String about;
  final Decimal rate;

  /// Sent back when changing it, so two people cannot overwrite each other.
  final int revision;

  factory CustomerPrice.fromJson(Map<String, dynamic> json) => CustomerPrice(
    productId: json['productId'] as String,
    productName:
        (json['product'] as Map?)?.cast<String, dynamic>()['name'] as String? ??
        '',
    about: [
      (json['product'] as Map?)?['size'] as String? ?? '',
      ProductVariant.fromWire((json['product'] as Map?)?['variant'])?.label ??
          '',
    ].where((part) => part.isNotEmpty).join(' · '),
    rate: Money.parse(json['rate']),
    revision: wholeNumber(json['revision']),
  );
}

/// What a posting is called in ledgers and cash flow.
String ledgerLabel(String kind) => switch (kind) {
  'INVOICE' => 'Sales invoice',
  'SALE_RETURN' => 'Goods returned',
  'PURCHASE_RETURN' => 'Goods returned to supplier',
  'CUSTOMER_REFUND' => 'Refund paid',
  'SUPPLIER_REFUND' => 'Refund received',
  'CUSTOMER_OPENING_CREDIT' => 'Opening credit',
  'SUPPLIER_OPENING_ADVANCE' => 'Opening advance',
  'ACCOUNT_OPENING_CORRECTION' => 'Opening balance correction',
  'CUSTOMER_RECEIPT' => 'Payment received',
  'RECEIPT_REVERSAL' => 'Payment reversed',
  'PURCHASE' => 'Purchase bill',
  'SUPPLIER_PAYMENT' => 'Payment made',
  'CUSTOMER_PAYMENT' => 'Payment received',
  'CUSTOMER_OPENING' || 'SUPPLIER_OPENING' => 'Opening balance',
  'OPENING' => 'Opening balance',
  'EXPENSE' => 'Expense',
  'TRANSFER' => 'Transfer',
  'CONTRIBUTION' => 'Owner contribution',
  'WITHDRAWAL' => 'Owner withdrawal',
  _ =>
    kind
        .split('_')
        .map(
          (word) => word.isEmpty
              ? word
              : word[0].toUpperCase() + word.substring(1).toLowerCase(),
        )
        .join(' '),
};
