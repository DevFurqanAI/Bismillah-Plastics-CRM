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
import '../../transactions/screens/return_screen.dart';
import '../../transactions/settlement.dart';
import '../../transactions/settlement_widgets.dart';
import '../sales_models.dart';
import '../sales_repository.dart';

class InvoiceDetailScreen extends ConsumerWidget {
  const InvoiceDetailScreen({super.key, required this.id});

  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final record = ref.watch(invoiceProvider(id));

    return switch (record) {
      AsyncError(:final error) =>
        (error is ApiException && error.statusCode == 404)
            ? const RecordUnavailableScreen(title: 'Invoice')
            : Scaffold(
                appBar: AppBar(title: const Text('Invoice')),
                body: ErrorState(
                  error: error,
                  onRetry: () => ref.invalidate(invoiceProvider(id)),
                ),
              ),
      AsyncData(:final value) => _Detail(invoice: value),
      _ => const Scaffold(body: Center(child: CircularProgressIndicator())),
    };
  }
}

class _Detail extends ConsumerStatefulWidget {
  const _Detail({required this.invoice});

  final Invoice invoice;

  @override
  ConsumerState<_Detail> createState() => _DetailState();
}

class _DetailState extends ConsumerState<_Detail> {
  bool _busy = false;

  Invoice get invoice => widget.invoice;

  Future<void> _issue() async {
    final payment = await askPayment(
      context,
      title: 'Issue invoice',
      message:
          'Stock is deducted and the customer is charged. Add a payment now, '
          'or leave it at zero for a credit sale.',
      maximum: invoice.total,
      confirmLabel: 'Issue',
    );
    if (payment == null) return;
    await _post(
      path: '/sales/invoices/${invoice.id}/issue',
      body: {'paid': payment.amount, 'accountId': ?payment.accountId},
      label: 'Issuing ${invoice.reference_}',
      saved: 'Invoice issued. Stock updated.',
    );
  }

  Future<void> _addReceipt() async {
    final payment = await askPayment(
      context,
      title: 'Record payment',
      message: 'Reduces what the customer owes and adds to the account.',
      maximum: invoice.outstanding,
      required: true,
      confirmLabel: 'Record',
    );
    if (payment == null) return;
    await _post(
      path: '/sales/receipts',
      body: {
        'invoiceId': invoice.id,
        'date': payment.date,
        'amount': payment.amount,
        'accountId': payment.accountId,
        'notes': '',
        'reference': payment.reference,
      },
      label:
          'Payment of PKR ${payment.amount} from ${invoice.customerName} '
          'for ${invoice.reference_}',
      saved: 'Payment recorded.',
    );
  }

  Future<void> _reverseReceipt(Receipt receipt) async {
    final reversal = await askReversal(
      context,
      title: 'Reverse ${receipt.reference_}?',
      message: receipt.accountName == null
          ? 'The customer owes this amount again. This payment was recorded '
                'before accounts existed, so no account balance changes.'
          : 'The customer owes this amount again and it is taken back out of '
                '${receipt.accountName}.',
    );
    if (reversal == null) return;
    await _post(
      path: '/sales/receipts/${receipt.id}/reverse',
      body: {'date': reversal.date, 'notes': reversal.notes},
      label: 'Reversal of ${receipt.reference_}',
      saved: 'Payment reversed.',
    );
  }

  Future<void> _cancel() async {
    final reversal = await askReversal(
      context,
      title: invoice.isDraft ? 'Cancel draft?' : 'Reverse invoice?',
      message: invoice.isDraft
          ? 'The draft is cancelled. Nothing was posted, so no stock or '
                'balances change.'
          : 'A linked reversal is created, stock is returned and the customer '
                'charge is undone. The original stays on record.',
    );
    if (reversal == null) return;
    await _post(
      path: '/sales/invoices/${invoice.id}/cancel',
      body: {'date': reversal.date, 'notes': reversal.notes},
      label:
          '${invoice.isDraft ? 'Cancelling' : 'Reversal of'} '
          '${invoice.reference_}',
      saved: invoice.isDraft ? 'Draft cancelled.' : 'Invoice reversed.',
    );
  }

  void _return() => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) => ReturnScreen(
        purchase: false,
        path: '/sales/invoices/${invoice.id}',
        reference: invoice.reference_,
        lines: [
          for (final line in invoice.lines)
            if (line.cansPerBundle == null && line.returned < line.quantity)
              ReturnableLine(
                line.id,
                line.productName,
                Decimal.fromInt(line.quantity - line.returned),
                line.rate,
              ),
        ],
      ),
    ),
  );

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

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final canWrite = ref.watch(permissionsProvider).contains('sales.write');
    final activeReceipts = invoice.receipts.where((r) => !r.isReversed);
    final settled =
        activeReceipts.isNotEmpty ||
        invoice.returns.any((row) => !row.reversed) ||
        invoice.allocations.any((row) => row.isActive);

    return Scaffold(
      appBar: AppBar(
        title: Text(invoice.reference_),
        actions: [
          ShareButton(
            files: {
              'Share or print invoice': () =>
                  documentFile(ref, invoiceDocument(invoice)),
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
                    Text(
                      invoice.customerName,
                      style: theme.textTheme.titleLarge,
                    ),
                    Text(
                      BusinessDate.display(invoice.date),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              Chip(
                label: Text(invoice.statusLabel),
                visualDensity: VisualDensity.compact,
              ),
            ],
          ),
          const SizedBox(height: 20),

          Text('Items', style: theme.textTheme.titleSmall),
          const SizedBox(height: 8),
          for (final line in invoice.lines)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      line.returned == 0
                          ? line.productName
                          : '${line.productName}\n${line.returned} returned',
                    ),
                  ),
                  Text(
                    '${line.quantityLabel} × ${Money.formatPlain(line.rate)}',
                  ),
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
              ),
            ),
          const Divider(height: 24),

          _Row('Subtotal', Money.format(invoice.subtotal)),
          _Row('Discount', Money.format(invoice.discount)),
          _Row('Charges', Money.format(invoice.charges)),
          _Row('Total', Money.format(invoice.total), emphasis: true),
          _Row('Received', Money.format(invoice.received)),
          if (invoice.credited > Decimal.zero)
            _Row('Credits and returns', Money.format(invoice.credited)),
          if (invoice.isLive)
            _Row('Outstanding', Money.format(invoice.outstanding)),
          if (invoice.notes.isNotEmpty) _Row('Notes', invoice.notes),

          if (invoice.receipts.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text('Payments', style: theme.textTheme.titleSmall),
            for (final receipt in invoice.receipts)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(receipt.reference_),
                subtitle: Text(
                  '${BusinessDate.display(receipt.date)}'
                  ' · ${receipt.accountLabel}'
                  '${receipt.isReversed ? ' · Reversed' : ''}',
                ),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      Money.formatPlain(receipt.amount),
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        decoration: receipt.isReversed
                            ? TextDecoration.lineThrough
                            : null,
                        color: receipt.isReversed
                            ? theme.colorScheme.onSurfaceVariant
                            : null,
                      ),
                    ),
                    if (canWrite && !receipt.isReversed)
                      IconButton(
                        icon: const Icon(Icons.undo, size: 18),
                        tooltip: 'Reverse payment',
                        onPressed: _busy
                            ? null
                            : () => _reverseReceipt(receipt),
                      ),
                  ],
                ),
              ),
          ],

          AllocationList(
            rows: invoice.allocations,
            ofSource: false,
            canWrite: ref.watch(permissionsProvider).contains('erp.write'),
          ),
          ChildList(title: 'Returns', prefix: 'SRN', rows: invoice.returns),
          if (invoice.isPosted) IssuedDetails(invoice.issuedAs),

          if (invoice.isReversal && invoice.reversesId != null)
            TextButton.icon(
              onPressed: () => context.push('/invoices/${invoice.reversesId}'),
              icon: const Icon(Icons.north_east, size: 16),
              label: const Text('View original invoice'),
            ),
          if (invoice.isReversed && invoice.reversalId != null)
            TextButton.icon(
              onPressed: () => context.push('/invoices/${invoice.reversalId}'),
              icon: const Icon(Icons.south_east, size: 16),
              label: Text('View reversal (INV-${invoice.reversalNumber})'),
            ),

          if (canWrite) ...[
            const SizedBox(height: 20),
            if (invoice.isDraft)
              FilledButton.icon(
                onPressed: _busy ? null : _issue,
                icon: const Icon(Icons.check_circle_outline),
                label: const Text('Issue invoice'),
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
            if (invoice.acceptsPayment) ...[
              const SizedBox(height: 10),
              FilledButton.tonalIcon(
                onPressed: _busy ? null : _addReceipt,
                icon: const Icon(Icons.payments_outlined),
                label: const Text('Record payment'),
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
            ],
            if (invoice.acceptsReturn) ...[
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
            if (invoice.isReversible) ...[
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _busy || settled ? null : _cancel,
                icon: const Icon(Icons.undo),
                label: Text(
                  invoice.isDraft
                      ? 'Cancel draft'
                      : 'Reverse invoice and return stock',
                ),
                style: OutlinedButton.styleFrom(
                  foregroundColor: theme.colorScheme.error,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
              if (settled)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    'Undo the payments, allocations and returns above before '
                    'reversing this invoice.',
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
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
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ),
          Text(
            value,
            style: emphasis
                ? theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  )
                : theme.textTheme.bodyMedium,
          ),
        ],
      ),
    );
  }
}
