import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:uuid/uuid.dart';

import '../../api/api_exception.dart';
import '../../auth/auth_controller.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/screens/not_found_screen.dart';
import '../../common/widgets/async_view.dart';
import '../../registers/register_models.dart';
import '../../registers/register_repository.dart';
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

  void _reload() {
    ref.invalidate(invoiceProvider(invoice.id));
    ref.read(invoiceListProvider.notifier).refresh();
    ref.invalidate(activeAccountsProvider);
  }

  Future<void> _issue() async {
    final accounts = await ref.read(activeAccountsProvider.future);
    if (!mounted) return;

    final result = await showDialog<({String paid, String? accountId})>(
      context: context,
      builder: (_) => _PaymentDialog(
        title: 'Issue invoice',
        message:
            'Stock is deducted and the customer is charged. Add a payment '
            'now, or leave it at zero for a credit sale.',
        maximum: invoice.total,
        accounts: accounts,
        confirmLabel: 'Issue',
      ),
    );
    if (result == null) return;

    await _run(() async {
      await ref
          .read(salesRepositoryProvider)
          .issue(
            invoice.id,
            requestId: const Uuid().v4(),
            paid: result.paid,
            accountId: result.accountId,
          );
      if (mounted) showSuccess(context, 'Invoice issued. Stock updated.');
    });
  }

  Future<void> _addReceipt() async {
    final accounts = await ref.read(activeAccountsProvider.future);
    if (!mounted) return;

    final result = await showDialog<({String paid, String? accountId})>(
      context: context,
      builder: (_) => _PaymentDialog(
        title: 'Record payment',
        message:
            'The payment is capped at the outstanding amount and increases '
            'the selected account.',
        maximum: invoice.outstanding,
        accounts: accounts,
        requireAccount: true,
        confirmLabel: 'Record',
      ),
    );
    if (result == null || result.accountId == null) return;

    await _run(() async {
      await ref.read(salesRepositoryProvider).addReceipt({
        'requestId': const Uuid().v4(),
        'invoiceId': invoice.id,
        'date': BusinessDate.today(),
        'amount': result.paid,
        'accountId': result.accountId,
        'notes': '',
        'reference': '',
      });
      if (mounted) showSuccess(context, 'Payment recorded.');
    });
  }

  Future<void> _reverseReceipt(Receipt receipt) async {
    final reason = await _askReason(
      'Reverse ${receipt.reference_}?',
      'The payment is undone and the account balance is restored.',
    );
    if (reason == null) return;

    await _run(() async {
      await ref
          .read(salesRepositoryProvider)
          .reverseReceipt(
            receipt.id,
            requestId: const Uuid().v4(),
            date: BusinessDate.today(),
            notes: reason,
          );
      if (mounted) showSuccess(context, 'Payment reversed.');
    });
  }

  Future<void> _cancel() async {
    final reason = await _askReason(
      invoice.isDraft ? 'Cancel draft?' : 'Cancel invoice?',
      invoice.isDraft
          ? 'The draft is cancelled. Nothing was posted, so no stock or '
                'balances change.'
          : 'A linked reversal invoice is created, stock is returned and the '
                'customer charge is undone. The original stays on record.',
    );
    if (reason == null) return;

    await _run(() async {
      await ref
          .read(salesRepositoryProvider)
          .cancel(
            invoice.id,
            requestId: const Uuid().v4(),
            date: BusinessDate.today(),
            notes: reason,
          );
      if (mounted) {
        showSuccess(
          context,
          invoice.isDraft ? 'Draft cancelled.' : 'Invoice reversed.',
        );
      }
    });
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
      _reload();
    } on ApiException catch (failure) {
      // PAYMENTS_EXIST, OVERPAYMENT, INSUFFICIENT_STOCK and friends all carry
      // a message that is safe and useful to show as-is.
      if (mounted) showApiError(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<String?> _askReason(String title, String message) {
    final controller = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(title),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(message),
            const SizedBox(height: 16),
            TextField(
              controller: controller,
              autofocus: true,
              decoration: const InputDecoration(
                labelText: 'Reason *',
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: const Text('Back'),
          ),
          FilledButton(
            onPressed: () {
              final reason = controller.text.trim();
              if (reason.isNotEmpty) Navigator.pop(dialogContext, reason);
            },
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final canWrite = ref.watch(permissionsProvider).contains('sales.write');
    final activeReceipts = invoice.receipts.where((r) => !r.isReversed);

    return Scaffold(
      appBar: AppBar(title: Text(invoice.reference_)),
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
                  Expanded(child: Text(line.productName)),
                  Text('${line.quantity} × ${Money.formatPlain(line.rate)}'),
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
          if (invoice.isPosted && !invoice.isReversed)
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
                  '${receipt.accountName != null ? ' · ${receipt.accountName}' : ''}'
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
            if (invoice.isReversible) ...[
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _busy ? null : _cancel,
                icon: const Icon(Icons.undo),
                label: Text(
                  invoice.isDraft
                      ? 'Cancel draft'
                      : 'Cancel invoice and return stock',
                ),
                style: OutlinedButton.styleFrom(
                  foregroundColor: theme.colorScheme.error,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
              if (activeReceipts.isNotEmpty && !invoice.isDraft)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    'Reverse the payments above before cancelling this invoice.',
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

/// Collects an amount and the account it moves through.
class _PaymentDialog extends StatefulWidget {
  const _PaymentDialog({
    required this.title,
    required this.message,
    required this.maximum,
    required this.accounts,
    required this.confirmLabel,
    this.requireAccount = false,
  });

  final String title;
  final String message;
  final Decimal maximum;
  final List<PaymentAccount> accounts;
  final String confirmLabel;
  final bool requireAccount;

  @override
  State<_PaymentDialog> createState() => _PaymentDialogState();
}

class _PaymentDialogState extends State<_PaymentDialog> {
  late final TextEditingController _amount = TextEditingController(
    text: widget.requireAccount ? Money.toRequest(widget.maximum) : '0',
  );
  String? _accountId;

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final entered = Money.parse(_amount.text.isEmpty ? '0' : _amount.text);
    final paying = entered > Decimal.zero;
    // The server caps a receipt at the outstanding amount and returns
    // 409 OVERPAYMENT; catch it here so the user is not round-tripped.
    final tooMuch = entered > widget.maximum;

    return AlertDialog(
      title: Text(widget.title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(widget.message),
          const SizedBox(height: 16),
          TextField(
            controller: _amount,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [
              FilteringTextInputFormatter.allow(
                RegExp(r'^\d{0,12}(\.\d{0,2})?'),
              ),
            ],
            decoration: InputDecoration(
              labelText: 'Amount (PKR)',
              border: const OutlineInputBorder(),
              helperText: 'Maximum ${Money.formatPlain(widget.maximum)}',
              errorText: tooMuch ? 'More than the outstanding amount.' : null,
            ),
            onChanged: (_) => setState(() {}),
          ),
          if (paying) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _accountId,
              isExpanded: true,
              decoration: const InputDecoration(
                labelText: 'Account *',
                border: OutlineInputBorder(),
              ),
              items: [
                for (final account in widget.accounts)
                  DropdownMenuItem(
                    value: account.id,
                    child: Text(account.name, overflow: TextOverflow.ellipsis),
                  ),
              ],
              onChanged: (value) => setState(() => _accountId = value),
            ),
          ],
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: tooMuch || (paying && _accountId == null)
              ? null
              : () => Navigator.pop(context, (
                  paid: _amount.text.trim().isEmpty ? '0' : _amount.text.trim(),
                  accountId: paying ? _accountId : null,
                )),
          child: Text(widget.confirmLabel),
        ),
      ],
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
