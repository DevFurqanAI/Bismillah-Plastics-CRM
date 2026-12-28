import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../auth/auth_controller.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/widgets/app_shell.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/paged_list.dart';
import '../register_models.dart';
import '../register_repository.dart';
import 'register_form_screen.dart';

class RegisterListScreen extends ConsumerWidget {
  const RegisterListScreen({super.key, required this.kind});

  final RegisterKind kind;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listing = ref.watch(registerListProvider(kind));
    final query = ref.watch(registerQueryProvider(kind));
    final canWrite = ref.watch(permissionsProvider).contains('erp.write');

    Future<void> openForm([RegisterRecord? existing]) async {
      final saved = await Navigator.push<bool>(
        context,
        MaterialPageRoute(
          builder: (_) => RegisterFormScreen(kind: kind, existing: existing),
        ),
      );
      if (saved ?? false) {
        ref.read(registerListProvider(kind).notifier).refresh();
      }
    }

    return AppShell(
      title: kind.plural,
      actions: [
        // As on the web, owner money is reached from the accounts it moves.
        if (kind == RegisterKind.accounts)
          PopupMenuButton<String>(
            tooltip: 'Owner money',
            icon: const Icon(Icons.savings_outlined),
            onSelected: (route) => context.push(route),
            itemBuilder: (_) => const [
              PopupMenuItem(
                value: '/transactions/CONTRIBUTION',
                child: Text('Owner contributions'),
              ),
              PopupMenuItem(
                value: '/transactions/WITHDRAWAL',
                child: Text('Owner withdrawals'),
              ),
            ],
          ),
      ],
      floatingActionButton: canWrite
          ? FloatingActionButton.extended(
              onPressed: openForm,
              icon: const Icon(Icons.add),
              label: Text('New ${kind.singular.toLowerCase()}'),
            )
          : null,
      body: switch (listing) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () =>
              ref.read(registerListProvider(kind).notifier).refresh(),
        ),
        AsyncData(:final value) => PagedListView<RegisterRecord>(
          state: value,
          header: ListFilterBar(
            query: query,
            total: value.total,
            searchHint: 'Search ${kind.plural.toLowerCase()}…',
            onChanged: (next) =>
                ref.read(registerQueryProvider(kind).notifier).update(next),
          ),
          filtered: query.search.isNotEmpty || query.status != 'active',
          emptyTitle: 'No ${kind.plural.toLowerCase()} yet',
          emptyMessage: 'Create the first one with the button below.',
          onRefresh: () =>
              ref.read(registerListProvider(kind).notifier).refresh(),
          onLoadMore: () =>
              ref.read(registerListProvider(kind).notifier).loadMore(),
          itemBuilder: (context, record) => _RegisterTile(
            record: record,
            onTap: canWrite ? () => openForm(record) : null,
            // An account's running statement is its ledger.
            onViewStatement: record is PaymentAccount
                ? () => context.push('/ledgers/accounts/${record.id}')
                : null,
          ),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _RegisterTile extends StatelessWidget {
  const _RegisterTile({required this.record, this.onTap, this.onViewStatement});

  final RegisterRecord record;
  final VoidCallback? onTap;
  final VoidCallback? onViewStatement;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final account = record is PaymentAccount ? record as PaymentAccount : null;
    final employee = record is Employee ? record as Employee : null;

    return ListTile(
      onTap: onTap,
      leading: account != null
          ? Icon(
              account.isBank
                  ? Icons.account_balance_outlined
                  : Icons.payments_outlined,
            )
          : employee != null
          ? const Icon(Icons.badge_outlined)
          : const Icon(Icons.label_outline),
      title: Row(
        children: [
          Expanded(
            child: Text(
              record.name,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontWeight: FontWeight.w500),
            ),
          ),
          if (!record.isActive)
            Text(
              'Inactive',
              style: theme.textTheme.labelSmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
        ],
      ),
      subtitle: switch (record) {
        PaymentAccount a => Text(
          'Opened ${BusinessDate.display(a.openingDate)}'
          '${a.details.isNotEmpty ? ' · ${a.details}' : ''}',
        ),
        Employee e => Text(
          [
            if (e.designation.isNotEmpty) e.designation,
            if (e.phone.isNotEmpty) e.phone,
            'Joined ${BusinessDate.display(e.joiningDate)}',
          ].join(' · '),
        ),
        _ => null,
      },
      trailing: account == null
          ? null
          : Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (account.balance != null)
                  Text(
                    Money.formatPlain(account.balance),
                    style: TextStyle(
                      fontWeight: FontWeight.w600,
                      color: account.balance! < Money.parse('0')
                          ? theme.colorScheme.error
                          : null,
                    ),
                  ),
                if (onViewStatement != null)
                  IconButton(
                    icon: const Icon(Icons.receipt_long_outlined, size: 20),
                    tooltip: 'Statement',
                    onPressed: onViewStatement,
                  ),
              ],
            ),
      isThreeLine: employee != null,
    );
  }
}
