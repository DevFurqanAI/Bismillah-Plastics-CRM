import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../api/api_exception.dart';
import '../../auth/auth_controller.dart';
import '../../common/business_date.dart';
import '../../common/document.dart';
import '../../common/money.dart';
import '../../common/share_file.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/paged_list.dart';
import '../../common/widgets/period_chips.dart';
import '../../common/widgets/record_picker.dart';
import '../../transactions/screens/transaction_form_screen.dart';
import '../../transactions/settlement.dart';
import '../../transactions/transaction_models.dart';
import '../sales_models.dart';
import '../sales_repository.dart';

/// Chronological ledger with a running balance, for a customer, supplier or
/// payment account.
class LedgerScreen extends ConsumerWidget {
  const LedgerScreen({super.key, required this.scope, required this.id});

  final LedgerScope scope;
  final String id;

  Future<List<LedgerEntry>> _entries(WidgetRef ref) async {
    final range = ref.read(ledgerRangeProvider((scope, id)))?.range;
    final rows = await wholeList(
      ref.read(accountClientProvider).client,
      '/erp/ledgers/${scope.path}/$id',
      {'from': ?range?.from, 'to': ?range?.to},
    );
    return rows.map(LedgerEntry.fromJson).toList();
  }

  /// An entry's effect in the two columns a statement has.
  static (Decimal, Decimal) _split(Decimal amount) =>
      amount < Decimal.zero ? (Decimal.zero, -amount) : (amount, Decimal.zero);

  List<String> get _headers => [
    'Date',
    'Entry',
    'Reference',
    scope == LedgerScope.accounts ? 'Money in' : 'Debit',
    scope == LedgerScope.accounts ? 'Money out' : 'Credit',
    'Balance',
  ];

  Future<SharedFile> _csv(WidgetRef ref) async => csvFile(
    '${scope.path}-statement',
    [..._headers, 'Notes'],
    [
      for (final entry in await _entries(ref))
        [
          entry.date,
          ledgerLabel(entry.kind),
          entry.reference,
          Money.toRequest(_split(entry.amount).$1),
          Money.toRequest(_split(entry.amount).$2),
          Money.toRequest(entry.balance),
          entry.notes,
        ],
    ],
  );

  Future<SharedFile> _statement(WidgetRef ref, String name) async {
    final range = ref.read(ledgerRangeProvider((scope, id)))?.range;
    // Balances and entries come from separate reads, so they are only used
    // together when they agree.
    final entries = await _entries(ref);
    final ledger = await ref
        .read(salesRepositoryProvider)
        .ledger(scope, id, from: range?.from, to: range?.to);
    if (ledger.total != entries.length ||
        (entries.isNotEmpty && entries.last.balance != ledger.balance)) {
      throw ApiException.local(
        'Entries are being made while this file is prepared. Try again in a '
        'moment.',
      );
    }
    return documentFile(
      ref,
      PrintableDocument(
        title: '${scope.title} · $name',
        fileName: '${scope.path}-statement',
        textColumns: 3,
        summary: [
          (
            'Period',
            range == null ? 'All entries' : '${range.from} to ${range.to}',
          ),
          ('Balance before range', Money.format(ledger.opening)),
          ('Balance through end date', Money.format(ledger.balance)),
        ],
        headers: _headers,
        rows: [
          for (final entry in entries)
            [
              entry.date,
              ledgerLabel(entry.kind),
              entry.reference,
              Money.formatPlain(_split(entry.amount).$1),
              Money.formatPlain(_split(entry.amount).$2),
              Money.formatPlain(entry.balance),
            ],
        ],
        notes: [_Summary._meaning(scope, ledger.balance)],
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final key = (scope, id);
    final ledger = ref.watch(ledgerProvider(key));
    final controller = ref.read(ledgerProvider(key).notifier);
    final range = ref.watch(ledgerRangeProvider(key));

    final name = ledger.hasValue ? controller.summary?.name : null;
    final canWrite = ref.watch(permissionsProvider).contains('erp.write');

    return Scaffold(
      appBar: AppBar(
        title: Text(scope.title),
        actions: [
          if (canWrite && name != null)
            PopupMenuButton<TxKind>(
              tooltip: 'Opening balance',
              icon: const Icon(Icons.flag_outlined),
              itemBuilder: (_) => [
                for (final (kind, label) in switch (scope) {
                  LedgerScope.customers => const [
                    (TxKind.customerOpening, 'Opening: customer owed us'),
                    (
                      TxKind.customerOpeningCredit,
                      'Opening: we held their credit',
                    ),
                  ],
                  LedgerScope.suppliers => const [
                    (TxKind.supplierOpening, 'Opening: we owed supplier'),
                    (
                      TxKind.supplierOpeningAdvance,
                      'Opening: we had paid in advance',
                    ),
                  ],
                  LedgerScope.accounts => const [
                    (
                      TxKind.accountOpeningCorrection,
                      'Correct opening balance',
                    ),
                  ],
                })
                  PopupMenuItem(value: kind, child: Text(label)),
              ],
              onSelected: (kind) => Navigator.push<bool>(
                context,
                MaterialPageRoute(
                  builder: (_) => TransactionFormScreen(
                    kind: kind,
                    party: scope == LedgerScope.accounts
                        ? null
                        : PickedRecord(id, name),
                    account: scope == LedgerScope.accounts
                        ? PickedRecord(id, name)
                        : null,
                  ),
                ),
              ),
            ),
          if (name != null && ledger.value!.total > 0)
            ShareButton(
              files: {
                'Statement as PDF': () => _statement(ref, name),
                'Statement as CSV': () => _csv(ref),
              },
            ),
        ],
      ),
      body: switch (ledger) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.invalidate(ledgerProvider(key)),
        ),
        AsyncData(:final value) => PagedListView<LedgerEntry>(
          state: value,
          emptyTitle: 'No entries',
          emptyMessage: range == null
              ? 'Transactions will appear here as they are posted.'
              : 'Nothing was posted between these dates.',
          onRefresh: controller.refresh,
          onLoadMore: controller.loadMore,
          header: _Summary(
            ledger: controller.summary!,
            scope: scope,
            range: range,
            onPeriod: ref.read(ledgerRangeProvider(key).notifier).select,
            position: scope == LedgerScope.accounts
                ? null
                : _Position(scope: scope, id: id),
          ),
          itemBuilder: (context, entry) => _EntryRow(entry: entry),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _Summary extends StatelessWidget {
  const _Summary({
    required this.ledger,
    required this.scope,
    required this.range,
    required this.onPeriod,
    this.position,
  });

  final Ledger ledger;
  final LedgerScope scope;
  final Period? range;
  final ValueChanged<Period?> onPeriod;
  final Widget? position;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(ledger.name, style: theme.textTheme.titleLarge),
          const SizedBox(height: 8),
          PeriodChips(value: range, allowAll: true, onChanged: onPeriod),
          const SizedBox(height: 12),
          Card(
            margin: EdgeInsets.zero,
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                children: [
                  _row(context, 'Opening balance', ledger.opening),
                  const Divider(height: 18),
                  _row(
                    context,
                    'Closing balance',
                    ledger.balance,
                    emphasis: true,
                  ),
                  const SizedBox(height: 6),
                  Text(
                    _meaning(scope, ledger.balance),
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                    textAlign: TextAlign.center,
                  ),
                ],
              ),
            ),
          ),
          ?position,
          const SizedBox(height: 16),
          Text(
            '${ledger.total} ${ledger.total == 1 ? 'entry' : 'entries'}',
            style: theme.textTheme.titleSmall,
          ),
        ],
      ),
    );
  }

  Widget _row(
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
  static String _meaning(LedgerScope scope, Decimal balance) {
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

/// What makes up the balance today, whatever dates the ledger shows.
class _Position extends ConsumerWidget {
  const _Position({required this.scope, required this.id});

  final LedgerScope scope;
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final key = (scope: scope, id: id, side: OpenSide.credits);
    final items = ref.watch(openItemsProvider(key));
    final totals = items.hasValue
        ? ref.read(openItemsProvider(key).notifier).totals
        : null;
    if (items.hasError) {
      return const Padding(
        padding: EdgeInsets.only(top: 12),
        child: Text('Unallocated amounts could not be loaded.'),
      );
    }
    if (totals == null) return const SizedBox.shrink();
    final any = totals.unallocated > Decimal.zero;
    return Column(
      children: [
        ListTile(
          contentPadding: EdgeInsets.zero,
          dense: true,
          title: const Text('Outstanding on documents'),
          trailing: Text(Money.formatPlain(totals.owed)),
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          dense: true,
          title: Text(
            scope == LedgerScope.customers
                ? 'Unallocated customer credit'
                : 'Unallocated supplier advance',
          ),
          subtitle: any ? const Text('Tap to allocate or refund') : null,
          trailing: Text(Money.formatPlain(totals.unallocated)),
          onTap: any
              ? () => context.push('/open-items/${scope.path}/$id')
              : null,
        ),
      ],
    );
  }
}

class _EntryRow extends StatelessWidget {
  const _EntryRow({required this.entry});

  final LedgerEntry entry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final increases = entry.amount > Decimal.zero;
    final route = entry.sourceRoute;

    return ListTile(
      onTap: route == null ? null : () => context.push(route),
      title: Text(
        ledgerLabel(entry.kind),
        style: const TextStyle(fontWeight: FontWeight.w500),
      ),
      subtitle: Text(
        [
          [
            if (entry.reference.isNotEmpty) entry.reference,
            BusinessDate.display(entry.date),
          ].join(' · '),
          if (entry.notes.isNotEmpty) entry.notes,
        ].join('\n'),
      ),
      isThreeLine: entry.notes.isNotEmpty,
      trailing: Column(
        mainAxisAlignment: MainAxisAlignment.center,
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
            'Balance ${Money.formatPlain(entry.balance)}',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );
  }
}
