import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../common/widgets/app_shell.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/paged_list.dart';
import '../../masters/master_models.dart';
import '../../masters/master_repository.dart';
import '../sales_repository.dart';

/// Pick a party, then see their ledger — the same two-step the web workspace
/// uses for Customer ledgers and Supplier ledgers.
class LedgerIndexScreen extends ConsumerWidget {
  const LedgerIndexScreen({super.key, required this.scope});

  final LedgerScope scope;

  MasterKind get _kind => scope == LedgerScope.customers
      ? MasterKind.customers
      : MasterKind.suppliers;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listing = ref.watch(masterListProvider(_kind));
    final query = ref.watch(masterQueryProvider(_kind));

    return AppShell(
      title: scope == LedgerScope.customers
          ? 'Customer ledgers'
          : 'Supplier ledgers',
      body: switch (listing) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.read(masterListProvider(_kind).notifier).refresh(),
        ),
        AsyncData(:final value) => PagedListView<MasterRecord>(
          state: value,
          header: ListFilterBar(
            query: query,
            total: value.total,
            searchHint: 'Search ${_kind.plural.toLowerCase()}…',
            onChanged: (next) =>
                ref.read(masterQueryProvider(_kind).notifier).update(next),
          ),
          filtered: query.search.isNotEmpty || query.status != 'active',
          emptyTitle: 'No ${_kind.plural.toLowerCase()} yet',
          emptyMessage:
              'Create a ${_kind.singular.toLowerCase()} before viewing a '
              'ledger.',
          onRefresh: () =>
              ref.read(masterListProvider(_kind).notifier).refresh(),
          onLoadMore: () =>
              ref.read(masterListProvider(_kind).notifier).loadMore(),
          itemBuilder: (context, record) => ListTile(
            title: Text(record.name, overflow: TextOverflow.ellipsis),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push('/ledgers/${scope.path}/${record.id}'),
          ),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}
