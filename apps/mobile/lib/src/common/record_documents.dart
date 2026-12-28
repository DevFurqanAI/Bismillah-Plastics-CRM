import 'package:decimal/decimal.dart';

import '../dashboard/dashboard_models.dart';
import '../materials/material_models.dart';
import '../sales/sales_models.dart';
import '../transactions/transaction_models.dart';
import 'business_date.dart';
import 'document.dart';
import 'money.dart';

/// The documents the web prints, built from the same saved records.

PrintableDocument invoiceDocument(Invoice invoice) => PrintableDocument(
  title: 'Sales invoice ${invoice.reference_}',
  fileName: invoice.reference_,
  letterhead: invoice.isPosted ? Letterhead.issued : Letterhead.current,
  issuedAs: invoice.isPosted ? invoice.issuedAs : null,
  summary: [
    ('Customer', invoice.customerName),
    ('Date', BusinessDate.display(invoice.date)),
    ('Status', invoice.statusLabel),
  ],
  headers: [
    'Product',
    'Quantity',
    if (invoice.returns.isNotEmpty) 'Returned',
    'Unit rate',
    'Amount',
  ],
  rows: [
    for (final line in invoice.lines)
      [
        line.productName,
        line.quantityLabel,
        if (invoice.returns.isNotEmpty) '${line.returned}',
        Money.format(line.rate),
        Money.format(line.total),
      ],
  ],
  totals: [
    ('Subtotal', Money.format(invoice.subtotal)),
    ('Discount', Money.format(invoice.discount)),
    ('Charges', Money.format(invoice.charges)),
    ('Total', Money.format(invoice.total)),
    ('Received', Money.format(invoice.received)),
    if (invoice.credited > Decimal.zero)
      (
        'Settled by payments on account, credits and returns',
        Money.format(invoice.credited),
      ),
    if (invoice.isLive) ('Outstanding', Money.format(invoice.outstanding)),
  ],
  notes: [
    if (invoice.notes.isNotEmpty) invoice.notes,
    if (invoice.cancellationReason.isNotEmpty)
      'Cancellation reason: ${invoice.cancellationReason}',
  ],
);

PrintableDocument receiptDocument(Receipt receipt) => PrintableDocument(
  title: 'Customer receipt ${receipt.reference_}',
  // General customer payments also count from REC-1, so say which this is.
  fileName: '${receipt.reference_}-INV-${receipt.invoiceNumber}',
  letterhead: Letterhead.issued,
  issuedAs: receipt.issuedAs,
  summary: [
    ('Customer', receipt.customerName ?? '—'),
    ('Invoice', 'INV-${receipt.invoiceNumber}'),
    ('Date', BusinessDate.display(receipt.date)),
    ('Amount', Money.format(receipt.amount)),
    ('Account', receipt.accountLabel),
    if (receipt.reference.isNotEmpty) ('Reference', receipt.reference),
    if (receipt.isReversed)
      (
        'Reversed',
        [
          BusinessDate.display(receipt.reversedOn),
          if (receipt.reversalReason.isNotEmpty) receipt.reversalReason,
        ].join(' · '),
      ),
  ],
  notes: [if (receipt.notes.isNotEmpty) receipt.notes],
);

PrintableDocument transactionDocument(Transaction tx) {
  final inventory = tx.kind.isInventory;
  final issued = !tx.isDraft && !tx.isCancelled;
  final standing = tx.isPosted && tx.isReversible;
  return PrintableDocument(
    title: '${tx.kind.singular} ${tx.reference_}',
    fileName: '${tx.kind.singular} ${tx.reference_}'.replaceAll(' ', '-'),
    letterhead: issued ? Letterhead.issued : Letterhead.current,
    issuedAs: issued ? tx.issuedAs : null,
    summary: [
      if (tx.partyName.isNotEmpty)
        (
          tx.customerId != null
              ? 'Customer'
              : tx.supplierId != null
              ? 'Supplier'
              : 'Party',
          tx.partyName,
        ),
      if (tx.categoryName != null) ('Category', tx.categoryName!),
      if (tx.employeeName != null) ('Employee', tx.employeeName!),
      ('Date', BusinessDate.display(tx.date)),
      ('Status', tx.statusLabel),
    ],
    headers: tx.supplies.isNotEmpty
        ? _supplyHeaders(tx)
        : tx.lines.isEmpty
        ? const []
        : [
            'Product',
            'Quantity',
            if (tx.kind == TxKind.saleReturn) 'Of these, damaged',
            if (tx.kind == TxKind.damage) 'Unit cost',
            if (tx.kind.isBill && tx.returns.isNotEmpty) 'Returned',
            if (!inventory) ...['Unit rate', 'Line total'],
          ],
    rows: [
      ..._supplyRows(tx),
      if (tx.supplies.isEmpty)
        for (final line in tx.lines)
          [
            line.productName,
            '${tx.kind == TxKind.purchaseReturn ? line.quantity.abs() : line.quantity}',
            if (tx.kind == TxKind.saleReturn) '${line.damaged}',
            if (tx.kind == TxKind.damage)
              line.costs.isNotEmpty
                  ? '${Money.format(line.costs.last.cost)} (supplied later)'
                  : Money.format(line.unitCost, unavailable: 'Unknown'),
            if (tx.kind.isBill && tx.returns.isNotEmpty) '${line.returned}',
            if (!inventory) ...[
              Money.format(line.rate),
              Money.format(line.total),
            ],
          ],
    ],
    totals: [
      if (tx.kind.isBill || tx.kind.isReturn) ...[
        ('Subtotal', Money.format(tx.subtotal)),
        ('Discount', Money.format(tx.discount)),
        ('Charges', Money.format(tx.charges)),
      ],
      if (!inventory) ('Amount', Money.format(tx.amount)),
      if (standing && tx.outstanding != null)
        ('Outstanding', Money.format(tx.outstanding)),
      if (tx.isReversible && tx.available != null)
        ('Unallocated', Money.format(tx.available)),
      if (tx.incomingName != null) ('Account credited', tx.incomingName!),
      if (tx.outgoingName != null) ('Account debited', tx.outgoingName!),
      if (tx.reference.isNotEmpty) ('Reference', tx.reference),
    ],
    notes: [if (tx.notes.isNotEmpty) tx.notes],
  );
}

List<String> _supplyHeaders(Transaction tx) => switch (tx.kind) {
  TxKind.production => const [
    'Item',
    'Classification',
    'Quantity',
    'How known',
  ],
  TxKind.materialCount => const [
    'Material',
    'Classification',
    'In the books',
    'Counted',
    'Difference',
  ],
  _ when tx.kind.isInventory => const [
    'Material',
    'Classification',
    'Quantity',
  ],
  _ => [
    'Item',
    'Quantity',
    if (tx.kind.isBill && tx.returns.isNotEmpty) 'Returned',
    'Unit rate',
    'Line total',
  ],
};

/// Materials in their own units. Production starts with what was made.
List<List<String>> _supplyRows(Transaction tx) => tx.supplies.isEmpty
    ? const []
    : [
        if (tx.kind == TxKind.production)
          for (final line in tx.lines)
            [line.productName, 'Made', '${line.quantity}', 'Counted'],
        for (final line in tx.supplies)
          switch (tx.kind) {
            TxKind.production => [
              line.description,
              line.about,
              line.size,
              line.basis.label,
            ],
            TxKind.materialCount => [
              line.description,
              line.about,
              measure(line.bookQuantity, line.unit),
              measure(line.countedQuantity, line.unit),
              measure(line.quantity, line.unit),
            ],
            _ when tx.kind.isInventory => [
              line.description,
              line.about,
              measure(line.quantity, line.unit),
            ],
            _ => [
              line.description,
              line.size,
              if (tx.kind.isBill && tx.returns.isNotEmpty)
                line.unit == null ? '—' : measure(line.returned, line.unit),
              line.unit == null ? '—' : Money.format(line.rate),
              Money.format(line.total),
            ],
          },
      ];

/// Figures of the financial summary, in the order the web gives them.
List<(String, String)> financialFigures(DashboardSummary summary) {
  final f = summary.financial, p = summary.positions;
  return [
    ('Net sales', Money.format(f.sales)),
    ('Net purchases', Money.format(f.purchases)),
    ('Operating expenses', Money.format(f.expenses)),
    ('Customer receivables', Money.format(p.receivable)),
    ('Customers in credit', Money.format(p.customerCredits)),
    ('Supplier payables', Money.format(p.payable)),
    ('Suppliers in advance', Money.format(p.supplierAdvances)),
    (
      'Customer payments and credits not allocated',
      Money.format(p.customerUnallocated),
    ),
    (
      'Supplier payments and credits not allocated',
      Money.format(p.supplierUnallocated),
    ),
    ('Cash', Money.format(p.cash)),
    ('Bank', Money.format(p.bank)),
    ('Stock valuation estimate', Money.format(summary.stock.valuation)),
  ];
}

String financialBasis(DashboardSummary summary) =>
    'Receivables, payables, cash, bank and stock are at close of '
    '${BusinessDate.display(summary.asOf)}. Stock is valued at today’s '
    'standard unit costs.';

PrintableDocument financialDocument(
  DashboardSummary summary,
  DateRange range,
) => PrintableDocument(
  title: 'Financial and cash flow summary',
  fileName: 'financial-summary-${range.from}-to-${range.to}',
  summary: [('Period', '${range.from} to ${range.to}')],
  totals: financialFigures(summary),
  headers: summary.cashFlow.isEmpty
      ? const []
      : const ['Cash flow by posting type', 'Net amount'],
  rows: [
    for (final row in summary.cashFlow)
      [ledgerLabel(row.label), Money.format(row.amount)],
  ],
  notes: [financialBasis(summary)],
);

PrintableDocument profitDocument(DashboardSummary summary, DateRange range) {
  final f = summary.financial;
  return PrintableDocument(
    title: 'Profit & loss',
    fileName: 'profit-and-loss-${range.from}-to-${range.to}',
    summary: [('Period', '${range.from} to ${range.to}')],
    totals: [
      ('Net sales', Money.format(f.sales)),
      ('Sales returns', Money.format(f.returns)),
      ('Discounts, net of returns', Money.format(f.discounts)),
      ('Estimated cost of goods sold', Money.format(f.cogs)),
      ('Estimated gross profit', Money.format(f.gross)),
      ('Estimated inventory loss', Money.format(f.inventoryLoss)),
      ('Operating expenses', Money.format(f.expenses)),
      ('Estimated net profit', Money.format(f.net)),
    ],
    notes: [
      'Net sales are already after returns and discounts. Costs are the '
          'standard unit costs saved when each entry was posted.',
      'This is an estimate from standard costs entered by hand, not an actual '
          'cost of production. Materials bought are not an expense here.',
      if ((f.billed ?? Decimal.zero) != Decimal.zero)
        'Operating expenses include ${Money.format(f.billed)} of services and '
            'supplies on purchase bills.',
      if (f.cogs == null)
        'Cost and profit are unavailable because at least one sale or return '
            'in the period lacks a recorded cost.',
      if (f.uncostedLosses > 0)
        '${f.uncostedLosses} stock loss entries have no recorded cost, so the '
            'loss and net profit are unavailable. The known part is '
            '${Money.format(f.inventoryLossKnown)}.',
    ],
  );
}
