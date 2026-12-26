import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/widgets/async_view.dart';
import '../sales_models.dart';
import '../sales_repository.dart';

/// Chronological ledger with a running balance, for a customer, supplier or
/// payment account.
class LedgerScreen extends ConsumerWidget {
  const LedgerScreen({super.key, required this.scope, required this.id});

  final LedgerScope scope;
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final ledger = ref.watch(ledgerProvider((scope, id)));

    return Scaffold(
      appBar: AppBar(title: Text(scope.title)),
      body: switch (ledger) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.invalidate(ledgerProvider((scope, id))),
        ),
        AsyncData(:final value) => _LedgerBody(ledger: value, scope: scope),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _LedgerBody extends StatelessWidget {
  const _LedgerBody({required this.ledger, required this.scope});

  final Ledger ledger;
  final LedgerScope scope;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(ledger.name, style: theme.textTheme.titleLarge),
        const SizedBox(height: 12),
        Card(
          margin: EdgeInsets.zero,
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              children: [
                _summary(context, 'Opening balance', ledger.opening),
                const Divider(height: 18),
                _summary(
                  context,
                  'Closing balance',
                  ledger.balance,
                  emphasis: true,
                ),
                const SizedBox(height: 6),
                Text(
                  _balanceMeaning(scope, ledger.balance),
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                  textAlign: TextAlign.center,
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 20),

        if (ledger.entries.isEmpty)
          const EmptyState(
            title: 'No entries',
            message: 'Transactions will appear here as they are posted.',
          )
        else ...[
          Text('Entries', style: theme.textTheme.titleSmall),
          const SizedBox(height: 8),
          for (final entry in ledger.entries) _EntryRow(entry: entry),
          if (ledger.totalPages > 1)
            Padding(
              padding: const EdgeInsets.only(top: 16),
              child: Text(
                'Showing page ${ledger.page} of ${ledger.totalPages} '
                '(${ledger.total} entries).',
                textAlign: TextAlign.center,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ),
        ],
      ],
    );
  }

  Widget _summary(
    BuildContext context,
    String label,
    Decimal amount, {
    bool emphasis = false,
  }) {
    final theme = Theme.of(context);
    return Row(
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
          Money.format(amount),
          style: emphasis
              ? theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w700,
                )
              : theme.textTheme.bodyMedium,
        ),
      ],
    );
  }

  /// The sign means different things per ledger, so spell it out rather than
  /// leaving the user to infer it.
  static String _balanceMeaning(LedgerScope scope, Decimal balance) {
    if (balance == Decimal.zero) return 'Settled in full.';
    final positive = balance > Decimal.zero;
    return switch (scope) {
      LedgerScope.customers =>
        positive
            ? 'The customer owes this amount.'
            : 'The customer is in credit by this amount.',
      LedgerScope.suppliers =>
        positive
            ? 'This amount is payable to the supplier.'
            : 'An advance is held with the supplier.',
      LedgerScope.accounts =>
        positive
            ? 'Funds available in this account.'
            : 'This account is overdrawn.',
    };
  }
}

class _EntryRow extends StatelessWidget {
  const _EntryRow({required this.entry});

  final LedgerEntry entry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final increases = entry.amount > Decimal.zero;

    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  _label(entry.kind),
                  style: const TextStyle(fontWeight: FontWeight.w500),
                ),
                Text(
                  '${entry.reference} · ${BusinessDate.display(entry.date)}',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
                if (entry.notes.isNotEmpty)
                  Text(entry.notes, style: theme.textTheme.bodySmall),
              ],
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                '${increases ? '+' : ''}${Money.formatPlain(entry.amount)}',
                style: TextStyle(
                  fontWeight: FontWeight.w600,
                  color: increases
                      ? theme.colorScheme.onSurface
                      : theme.colorScheme.primary,
                ),
              ),
              Text(
                Money.formatPlain(entry.balance),
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  static String _label(String kind) => switch (kind) {
    'INVOICE' => 'Sales invoice',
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
}
