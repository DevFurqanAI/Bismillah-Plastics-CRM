import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../auth/auth_controller.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/paged_query.dart';
import '../../common/share_file.dart';
import '../../common/theme.dart';
import '../../common/widgets/app_shell.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/paged_list.dart';
import '../transaction_models.dart';
import '../transaction_repository.dart';
import 'transaction_form_screen.dart';

class TransactionListScreen extends ConsumerWidget {
  const TransactionListScreen({super.key, required this.kind});

  final TxKind kind;

  /// The columns the web exports, for every record the filters match.
  Future<SharedFile> _csv(WidgetRef ref) async {
    final rows = await wholeList(
      ref.read(accountClientProvider).client,
      '/erp/transactions',
      {
        ...ref
            .read(txQueryProvider(kind))
            .toParams(1, allow: ListQuery.transactions),
        'kind': kind.wire,
      },
    );
    return csvFile(
      kind.plural.toLowerCase().replaceAll(' ', '-'),
      [
        'Reference',
        'Date',
        'Party',
        'Items',
        'Employee',
        'Category',
        'Status',
        'Quantity',
        if (kind == TxKind.production) 'Materials used',
        'Amount (PKR)',
        'Notes',
      ],
      [
        for (final tx in rows.map(Transaction.fromJson))
          [
            tx.reference_,
            BusinessDate.display(tx.date),
            tx.partyName,
            tx.items,
            tx.employeeName,
            tx.categoryName,
            tx.statusLabel,
            kind.isInventory ? tx.stockMoved : null,
            if (kind == TxKind.production) tx.used,
            kind.isInventory ? null : Money.toRequest(tx.amount),
            tx.notes,
          ],
      ],
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listing = ref.watch(txListProvider(kind));
    final query = ref.watch(txQueryProvider(kind));
    final canWrite = ref.watch(permissionsProvider).contains('erp.write');

    return AppShell(
      title: kind.plural,
      actions: [
        // The web links these from the parent screen rather than the sidebar.
        if (kind == TxKind.expense)
          TextButton(
            onPressed: () => context.push('/registers/expense-categories'),
            child: const Text('Categories'),
          ),
        for (final (parent, child, label) in const [
          (TxKind.purchase, TxKind.purchaseReturn, 'Returns'),
          (TxKind.production, TxKind.recycling, 'Recycling'),
          (TxKind.supplierPayment, TxKind.supplierRefund, 'Refunds'),
          (TxKind.customerPayment, TxKind.customerRefund, 'Refunds'),
        ])
          if (kind == parent)
            TextButton(
              onPressed: () => context.push('/transactions/${child.wire}'),
              child: Text(label),
            ),
        if (kind == TxKind.customerPayment)
          TextButton(
            onPressed: () => context.push('/invoices'),
            child: const Text('Invoices'),
          ),
        if (listing case AsyncData(:final value) when value.total > 0)
          ShareButton(files: {'Export as CSV': () => _csv(ref)}),
      ],
      floatingActionButton: canWrite && !kind.isDerived
          ? FloatingActionButton.extended(
              onPressed: () async {
                final saved = await Navigator.push<bool>(
                  context,
                  MaterialPageRoute(
                    builder: (_) => TransactionFormScreen(kind: kind),
                  ),
                );
                if (saved ?? false) {
                  ref.read(txListProvider(kind).notifier).refresh();
                }
              },
              icon: const Icon(Icons.add),
              label: Text('New ${kind.singular.toLowerCase()}'),
            )
          : null,
      body: switch (listing) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.read(txListProvider(kind).notifier).refresh(),
        ),
        AsyncData(:final value) => PagedListView<Transaction>(
          state: value,
          header: ListFilterBar(
            query: query,
            total: value.total,
            searchHint: 'Search reference, name or notes…',
            // This endpoint has no active/inactive concept.
            showStatusFilter: false,
            filters: transactionFilters(kind),
            onChanged: (next) =>
                ref.read(txQueryProvider(kind).notifier).update(next),
          ),
          filtered: query.search.isNotEmpty || query.filterCount > 0,
          emptyTitle: 'No ${kind.plural.toLowerCase()} yet',
          emptyMessage: query.search.isNotEmpty
              ? 'Nothing matches "${query.search}".'
              : kind.isDerived
              ? 'These are made from the ${kind.isReturn ? 'invoice or bill' : 'payment or credit'} they belong to.'
              : 'Record the first one with the button below.',
          onRefresh: () => ref.read(txListProvider(kind).notifier).refresh(),
          onLoadMore: () => ref.read(txListProvider(kind).notifier).loadMore(),
          itemBuilder: (context, transaction) => _TransactionTile(
            transaction: transaction,
            onTap: () => context.push('/transactions/detail/${transaction.id}'),
          ),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _TransactionTile extends StatelessWidget {
  const _TransactionTile({required this.transaction, required this.onTap});

  final Transaction transaction;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tx = transaction;
    final inventory = tx.kind.isInventory;

    return ListTile(
      onTap: onTap,
      leading: CircleAvatar(
        radius: 18,
        backgroundColor: theme.colorScheme.surfaceContainerHighest,
        child: Icon(
          tx.kind.icon,
          size: 18,
          color: theme.colorScheme.onSurfaceVariant,
        ),
      ),
      title: Row(
        children: [
          Expanded(
            child: Text(
              tx.title,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontWeight: FontWeight.w500),
            ),
          ),
          Text(
            inventory ? tx.stockMoved : Money.formatPlain(tx.amount),
            style: const TextStyle(
              fontWeight: FontWeight.w600,
              fontFeatures: tabularFigures,
            ),
          ),
        ],
      ),
      subtitle: Padding(
        padding: const EdgeInsets.only(top: 2),
        child: Row(
          children: [
            Expanded(
              child: Text(
                '${tx.reference_} · ${BusinessDate.display(tx.date)}',
              ),
            ),
            const SizedBox(width: 8),
            StatusPill(tx.statusLabel, tone: toneForStatus(tx.statusLabel)),
          ],
        ),
      ),
    );
  }
}
