import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../auth/auth_controller.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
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
            onChanged: (next) =>
                ref.read(txQueryProvider(kind).notifier).update(next),
          ),
          filtered: query.search.isNotEmpty || query.status != 'active',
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
              tx.partyName.isNotEmpty
                  ? tx.partyName
                  : tx.categoryName ??
                        tx.lines.map((line) => line.productName).join(', '),
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontWeight: FontWeight.w500),
            ),
          ),
          Text(
            inventory
                ? '${tx.lines.isEmpty ? 0 : tx.lines.first.quantity}'
                : Money.formatPlain(tx.amount),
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
