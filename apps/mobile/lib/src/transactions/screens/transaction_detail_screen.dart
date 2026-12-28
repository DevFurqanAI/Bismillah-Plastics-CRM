import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../api/api_exception.dart';
import '../../auth/auth_controller.dart';
import '../../common/business_date.dart';
import '../../common/document.dart';
import '../../common/money.dart';
import '../../common/record_documents.dart';
import '../../common/screens/not_found_screen.dart';
import '../../common/share_file.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/posting_dialogs.dart';
import '../../common/widgets/submission_ui.dart';
import '../../materials/material_models.dart';
import '../settlement.dart';
import '../settlement_widgets.dart';
import '../transaction_models.dart';
import '../transaction_repository.dart';
import 'allocate_screen.dart';
import 'return_screen.dart';

class TransactionDetailScreen extends ConsumerWidget {
  const TransactionDetailScreen({super.key, required this.id});

  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final record = ref.watch(transactionProvider(id));

    return switch (record) {
      AsyncError(:final error) =>
        // A deleted or inaccessible record gets its own screen rather than a
        // raw error, since this is reachable from a stale link.
        (error is ApiException && error.statusCode == 404)
            ? const RecordUnavailableScreen(title: 'Transaction')
            : Scaffold(
                appBar: AppBar(title: const Text('Transaction')),
                body: ErrorState(
                  error: error,
                  onRetry: () => ref.invalidate(transactionProvider(id)),
                ),
              ),
      AsyncData(:final value) => _Detail(transaction: value),
      _ => const Scaffold(body: Center(child: CircularProgressIndicator())),
    };
  }
}

class _Detail extends ConsumerStatefulWidget {
  const _Detail({required this.transaction});

  final Transaction transaction;

  @override
  ConsumerState<_Detail> createState() => _DetailState();
}

class _DetailState extends ConsumerState<_Detail> {
  bool _busy = false;

  Transaction get tx => widget.transaction;

  Future<void> _reverse() async {
    final name = tx.kind.singular.toLowerCase();
    final reversal = await askReversal(
      context,
      title: tx.isDraft ? 'Cancel draft?' : 'Reverse $name?',
      message: tx.isDraft
          ? 'The draft will be cancelled. Nothing was posted, so no balances '
                'change.'
          : 'A linked reversal will be created. The original stays on record '
                'and its effects are undone.'
                '${tx.allocations.any((row) => row.isActive) ? ' What it settles will be outstanding again.' : ''}',
    );
    if (reversal == null) return;
    await _post(
      path: '/erp/transactions/${tx.id}/reverse',
      body: {'date': reversal.date, 'notes': reversal.notes},
      label:
          '${tx.isDraft ? 'Cancelling' : 'Reversal of'} $name '
          '${tx.reference_}',
      saved: tx.isDraft ? 'Draft cancelled.' : 'Reversal posted.',
    );
  }

  Future<void> _receive() async {
    final payment = await askPayment(
      context,
      title: 'Receive purchase',
      message:
          'Stock increases and the supplier is owed the bill. Add a payment '
          'now, or leave it at zero to pay later.',
      maximum: tx.amount,
      confirmLabel: 'Receive',
    );
    if (payment == null) return;
    await _post(
      path: '/erp/transactions/${tx.id}/receive',
      body: {'paid': payment.amount, 'accountId': ?payment.accountId},
      label: 'Receiving ${tx.reference_} from ${tx.partyName}',
      saved: 'Purchase received. Stock updated.',
    );
  }

  /// Pays this bill, so it is settled as well as the supplier's balance.
  Future<void> _pay() async {
    final payment = await askPayment(
      context,
      title: 'Pay bill',
      message: 'Reduces what is owed on ${tx.reference_}.',
      maximum: tx.outstanding!,
      required: true,
      confirmLabel: 'Pay',
    );
    if (payment == null) return;
    await _post(
      path: '/erp/transactions',
      body: {
        'kind': TxKind.supplierPayment.wire,
        'supplierId': tx.supplierId,
        'billId': tx.id,
        'date': payment.date,
        'amount': payment.amount,
        'accountId': payment.accountId,
        'reference': payment.reference,
        'notes': '',
      },
      label:
          'Payment of PKR ${payment.amount} to ${tx.partyName} for '
          '${tx.reference_}',
      saved: 'Payment recorded.',
    );
  }

  void _return() => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) => ReturnScreen(
        purchase: true,
        path: '/erp/transactions/${tx.id}',
        reference: tx.reference_,
        lines: [
          for (final line in tx.lines)
            if (line.returned < line.quantity)
              ReturnableLine(
                line.id,
                line.productName,
                Decimal.fromInt(line.quantity - line.returned),
                line.rate,
              ),
          // Services have no unit and cannot be sent back.
          for (final line in tx.supplies)
            if (line.unit != null && line.returned < line.quantity)
              ReturnableLine(
                line.id,
                line.description,
                line.quantity - line.returned,
                line.rate,
                line.unit,
              ),
        ],
      ),
    ),
  );

  Future<void> _supplyCost() async {
    final entered = await askUnitCost(context, tx.date);
    if (entered == null) return;
    await _post(
      path: '/erp/transactions/${tx.id}/cost-corrections',
      body: {'unitCost': entered.cost, 'notes': entered.reason},
      label: 'Cost of damage ${tx.reference_}',
      saved: 'Cost recorded.',
    );
  }

  void _allocate() => Navigator.push<void>(
    context,
    MaterialPageRoute(builder: (_) => AllocateScreen(source: tx)),
  );

  Future<void> _refund() async {
    final customer = tx.customerId != null;
    final payment = await askPayment(
      context,
      title: customer ? 'Refund customer' : 'Record supplier refund',
      message: customer
          ? 'Pays unallocated credit back to ${tx.partyName}.'
          : 'Records money ${tx.partyName} has paid back.',
      maximum: tx.available!,
      required: true,
      confirmLabel: 'Record',
    );
    if (payment == null) return;
    await _post(
      path: '/erp/transactions',
      body: {
        'kind': (customer ? TxKind.customerRefund : TxKind.supplierRefund).wire,
        'sourceId': tx.id,
        'date': payment.date,
        'amount': payment.amount,
        'accountId': payment.accountId,
        'reference': payment.reference,
        'notes': '',
      },
      label:
          'Refund of PKR ${payment.amount} '
          '${customer ? 'to' : 'from'} ${tx.partyName}',
      saved: 'Refund recorded.',
    );
  }

  Future<void> _post({
    required String path,
    required Map<String, dynamic> body,
    required String label,
    required String saved,
  }) async {
    if (_busy || !mounted) return;
    setState(() => _busy = true);
    final outcome = await submitPosting(
      context,
      ref,
      path: path,
      body: body,
      label: label,
    );
    if (!mounted) return;
    setState(() => _busy = false);
    reportPosting(context, outcome, saved);
  }

  /// Materials in their own units, and services on a bill.
  List<Widget> _supplies(ThemeData theme) {
    if (tx.supplies.isEmpty) {
      return [
        if (tx.kind == TxKind.production)
          Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: Text(
              'Recorded before materials were tracked, so what was used is not '
              'known.',
              style: theme.textTheme.bodySmall,
            ),
          ),
      ];
    }
    final money = !tx.kind.isInventory;
    return [
      Text(
        tx.kind == TxKind.production
            ? 'Materials used'
            : money
            ? 'Materials and services'
            : 'Materials',
        style: theme.textTheme.titleSmall,
      ),
      const SizedBox(height: 8),
      for (final line in tx.supplies)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(line.description),
                    Text(
                      [
                        line.about,
                        if (tx.kind == TxKind.production) line.basis.label,
                        if (tx.kind == TxKind.materialCount) ...[
                          'In the books ${measure(line.bookQuantity, line.unit)}',
                          'Counted ${measure(line.countedQuantity, line.unit)}',
                        ],
                        if (line.returned > Decimal.zero)
                          '${measure(line.returned, line.unit)} returned',
                      ].join(' · '),
                      style: theme.textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Text(
                line.unit == null
                    ? ''
                    : money
                    ? '${line.size} × ${Money.formatPlain(line.rate)}'
                    : tx.kind == TxKind.production
                    ? line.size
                    : measure(line.quantity, line.unit),
              ),
              if (money) ...[
                const SizedBox(width: 12),
                SizedBox(
                  width: 86,
                  child: Text(
                    Money.formatPlain(line.total),
                    textAlign: TextAlign.right,
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ],
          ),
        ),
      const Divider(height: 24),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final canWrite = ref.watch(permissionsProvider).contains('erp.write');
    final inventory = tx.kind.isInventory;

    return Scaffold(
      appBar: AppBar(
        title: Text(tx.kind.singular),
        actions: [
          ShareButton(
            files: {
              'Share or print document': () =>
                  documentFile(ref, transactionDocument(tx)),
            },
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(tx.reference_, style: theme.textTheme.titleLarge),
                    Text(
                      BusinessDate.display(tx.date),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              Chip(
                label: Text(tx.statusLabel),
                visualDensity: VisualDensity.compact,
              ),
            ],
          ),
          const SizedBox(height: 20),

          if (tx.partyName.isNotEmpty) _Row('Party', tx.partyName),
          if (tx.categoryName != null) _Row('Category', tx.categoryName!),
          if (tx.employeeName != null) _Row('Employee', tx.employeeName!),

          if (tx.lines.isNotEmpty) ...[
            Text('Items', style: theme.textTheme.titleSmall),
            const SizedBox(height: 8),
            for (final line in tx.lines)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        [
                          line.productName,
                          if (line.returned > 0) '${line.returned} returned',
                          if (line.damaged > 0) '${line.damaged} damaged',
                          if (tx.kind == TxKind.damage)
                            line.unitCost == null
                                ? 'Unit cost unknown'
                                : 'Unit cost ${Money.formatPlain(line.unitCost)}',
                          for (final given in line.costs)
                            'Cost supplied ${BusinessDate.display(given.date)}: '
                                '${Money.formatPlain(given.cost)} '
                                '(${given.reason})',
                        ].join('\n'),
                      ),
                    ),
                    Text(
                      inventory
                          ? '${line.quantity}'
                          : '${tx.kind == TxKind.purchaseReturn ? line.quantity.abs() : line.quantity} × ${Money.formatPlain(line.rate)}',
                    ),
                    if (!inventory) ...[
                      const SizedBox(width: 12),
                      SizedBox(
                        width: 86,
                        child: Text(
                          Money.formatPlain(line.total),
                          textAlign: TextAlign.right,
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            const Divider(height: 24),
          ],
          ..._supplies(theme),

          if (!inventory) ...[
            if (tx.kind.isBill || tx.kind.isReturn) ...[
              _Row('Subtotal', Money.format(tx.subtotal)),
              _Row('Discount', Money.format(tx.discount)),
              _Row('Charges', Money.format(tx.charges)),
            ],
            _Row('Amount', Money.format(tx.amount), emphasis: true),
            if (tx.outstanding != null && tx.isPosted && tx.isReversible)
              _Row('Outstanding', Money.format(tx.outstanding)),
            if (tx.available != null && tx.isReversible)
              _Row('Unallocated', Money.format(tx.available)),
          ],

          if (tx.incomingName != null)
            _Row('Account credited', tx.incomingName!),
          if (tx.outgoingName != null)
            _Row('Account debited', tx.outgoingName!),
          if (tx.reference.isNotEmpty) _Row('Reference', tx.reference),
          if (tx.notes.isNotEmpty) _Row('Notes', tx.notes),

          if (tx.payments.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text('Payments', style: theme.textTheme.titleSmall),
            const SizedBox(height: 8),
            for (final payment in tx.payments)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text('VCH-${payment.number}'),
                subtitle: Text(BusinessDate.display(payment.date)),
                trailing: Text(
                  '${payment.isReversal ? '−' : ''}'
                  '${Money.formatPlain(payment.amount)}',
                  style: TextStyle(
                    fontWeight: FontWeight.w600,
                    color: payment.isReversal ? theme.colorScheme.error : null,
                  ),
                ),
                onTap: () => context.push('/transactions/detail/${payment.id}'),
              ),
          ],

          AllocationList(
            rows: tx.allocations,
            ofSource: true,
            canWrite: canWrite,
          ),
          AllocationList(
            rows: tx.settlements,
            ofSource: false,
            canWrite: canWrite,
          ),
          ChildList(title: 'Returns', prefix: 'PRN', rows: tx.returns),
          ChildList(title: 'Refunds', prefix: 'RFD', rows: tx.refunds),
          for (final origin in [?tx.invoice, ?tx.source])
            TextButton.icon(
              onPressed: () => context.push(origin.route),
              icon: const Icon(Icons.north_east, size: 16),
              label: Text(
                'From ${origin.label.toLowerCase()} '
                '${origin.reference}',
              ),
            ),
          if (tx.isPosted) IssuedDetails(tx.issuedAs),

          if (tx.isReversal && tx.reversesId != null)
            TextButton.icon(
              onPressed: () =>
                  context.push('/transactions/detail/${tx.reversesId}'),
              icon: const Icon(Icons.north_east, size: 16),
              label: const Text('View original'),
            ),
          if (tx.isReversed && tx.reversalId != null)
            TextButton.icon(
              onPressed: () =>
                  context.push('/transactions/detail/${tx.reversalId}'),
              icon: const Icon(Icons.south_east, size: 16),
              label: Text(
                'View reversal (${tx.kind.prefix}-${tx.reversalNumber})',
              ),
            ),

          if (canWrite) ...[
            const SizedBox(height: 20),
            if (tx.kind.isBill && tx.isDraft)
              FilledButton.icon(
                onPressed: _busy ? null : _receive,
                icon: const Icon(Icons.inventory_outlined),
                label: const Text('Receive purchase'),
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
            if (tx.isOpenBill)
              FilledButton.icon(
                onPressed: _busy ? null : _pay,
                icon: const Icon(Icons.price_check_outlined),
                label: const Text('Pay this bill'),
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
            if (tx.hasAvailable) ...[
              FilledButton.icon(
                onPressed: _busy ? null : _allocate,
                icon: const Icon(Icons.link),
                label: const Text('Allocate to documents'),
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _busy ? null : _refund,
                icon: const Icon(Icons.currency_exchange),
                label: Text(
                  tx.customerId != null
                      ? 'Refund customer'
                      : 'Record supplier refund',
                ),
                style: OutlinedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
            ],
            if (tx.missesCost) ...[
              OutlinedButton.icon(
                onPressed: _busy ? null : _supplyCost,
                icon: const Icon(Icons.edit_note),
                label: Text(
                  tx.lines.first.costs.isEmpty
                      ? 'Supply missing cost'
                      : 'Correct supplied cost',
                ),
                style: OutlinedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
            ],
            if (tx.acceptsReturn) ...[
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _busy ? null : _return,
                icon: const Icon(Icons.assignment_return_outlined),
                label: const Text('Return goods'),
                style: OutlinedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
            ],
            if (tx.isReversible) ...[
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _busy || tx.serverReversible == false
                    ? null
                    : _reverse,
                icon: const Icon(Icons.undo),
                label: Text(
                  tx.isDraft
                      ? 'Cancel draft'
                      : tx.kind.isBill
                      ? 'Reverse bill and return stock'
                      : 'Reverse ${tx.kind.singular.toLowerCase()}',
                ),
                style: OutlinedButton.styleFrom(
                  foregroundColor: theme.colorScheme.error,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
              if (tx.serverReversible == false)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    'Undo the payments, allocations, returns and refunds above '
                    'before reversing this.',
                    style: theme.textTheme.bodySmall,
                    textAlign: TextAlign.center,
                  ),
                ),
            ],
          ],
        ],
      ),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row(this.label, this.value, {this.emphasis = false});

  final String label;
  final String value;
  final bool emphasis;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 130,
            child: Text(
              label,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: emphasis
                  ? theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                    )
                  : theme.textTheme.bodyMedium,
            ),
          ),
        ],
      ),
    );
  }
}
