import 'package:flutter/material.dart';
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
import '../transaction_models.dart';
import '../transaction_repository.dart';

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
    final reason = await _askReason(
      title: tx.isDraft
          ? 'Cancel draft?'
          : 'Reverse ${tx.kind.singular.toLowerCase()}?',
      message: tx.isDraft
          ? 'The draft will be cancelled. Nothing was posted, so no balances '
                'change.'
          : 'A linked reversal will be created. The original stays on record '
                'and its effects are undone.',
    );
    if (reason == null) return;

    setState(() => _busy = true);
    try {
      await ref
          .read(transactionRepositoryProvider)
          .reverse(
            tx.id,
            requestId: const Uuid().v4(),
            date: BusinessDate.today(),
            notes: reason,
          );
      ref.invalidate(transactionProvider(tx.id));
      ref.read(txListProvider(tx.kind).notifier).refresh();
      ref.invalidate(activeAccountsProvider);
      if (mounted) {
        showSuccess(
          context,
          tx.isDraft ? 'Draft cancelled.' : 'Reversal posted.',
        );
      }
    } on ApiException catch (failure) {
      // PAYMENTS_EXIST and REVERSAL_DATE arrive here with a usable message.
      if (mounted) showApiError(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _receive() async {
    final accounts = await ref.read(activeAccountsProvider.future);
    if (!mounted) return;

    final result = await showDialog<({String paid, String? accountId})>(
      context: context,
      builder: (dialogContext) => _ReceiveDialog(accounts: accounts),
    );
    if (result == null) return;

    setState(() => _busy = true);
    try {
      await ref
          .read(transactionRepositoryProvider)
          .receive(
            tx.id,
            requestId: const Uuid().v4(),
            paid: result.paid,
            accountId: result.accountId,
          );
      ref.invalidate(transactionProvider(tx.id));
      ref.read(txListProvider(tx.kind).notifier).refresh();
      ref.invalidate(activeAccountsProvider);
      if (mounted) showSuccess(context, 'Purchase received. Stock updated.');
    } on ApiException catch (failure) {
      if (mounted) showApiError(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<String?> _askReason({required String title, required String message}) {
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
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () {
              final reason = controller.text.trim();
              // The server requires a non-empty reason.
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
    final canWrite = ref.watch(permissionsProvider).contains('erp.write');
    final inventory = tx.kind.isInventory;

    return Scaffold(
      appBar: AppBar(title: Text(tx.kind.singular)),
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
                    Expanded(child: Text(line.productName)),
                    Text(
                      inventory
                          ? '${line.quantity}'
                          : '${line.quantity} × ${Money.formatPlain(line.rate)}',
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

          if (!inventory) ...[
            if (tx.kind.isBill) ...[
              _Row('Subtotal', Money.format(tx.subtotal)),
              _Row('Discount', Money.format(tx.discount)),
              _Row('Charges', Money.format(tx.charges)),
            ],
            _Row('Amount', Money.format(tx.amount), emphasis: true),
            if (tx.outstanding != null && tx.isPosted && tx.isReversible)
              _Row('Outstanding', Money.format(tx.outstanding)),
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
            if (tx.isReversible) ...[
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _busy ? null : _reverse,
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
            ],
          ],
        ],
      ),
    );
  }
}

class _ReceiveDialog extends StatefulWidget {
  const _ReceiveDialog({required this.accounts});

  final List<PaymentAccount> accounts;

  @override
  State<_ReceiveDialog> createState() => _ReceiveDialogState();
}

class _ReceiveDialogState extends State<_ReceiveDialog> {
  final _paid = TextEditingController(text: '0');
  String? _accountId;

  @override
  void dispose() {
    _paid.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final payingNow =
        Money.parse(_paid.text.isEmpty ? '0' : _paid.text) > Money.parse('0');

    return AlertDialog(
      title: const Text('Receive purchase'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text(
            'Stock increases and the supplier payable is recorded. Add a '
            'payment now, or leave it at zero to pay later.',
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _paid,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: const InputDecoration(
              labelText: 'Paid now (PKR)',
              border: OutlineInputBorder(),
            ),
            onChanged: (_) => setState(() {}),
          ),
          if (payingNow) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _accountId,
              isExpanded: true,
              decoration: const InputDecoration(
                labelText: 'Paid from *',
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
          // The schema requires an account exactly when paid is above zero.
          onPressed: payingNow && _accountId == null
              ? null
              : () => Navigator.pop(context, (
                  paid: _paid.text.trim().isEmpty ? '0' : _paid.text.trim(),
                  accountId: payingNow ? _accountId : null,
                )),
          child: const Text('Receive'),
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
