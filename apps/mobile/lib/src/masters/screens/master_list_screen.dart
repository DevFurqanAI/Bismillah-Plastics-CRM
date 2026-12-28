import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../auth/auth_controller.dart';
import '../../common/money.dart';
import '../../common/widgets/app_shell.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/list_filters.dart';
import '../../common/widgets/paged_list.dart';
import '../master_models.dart';
import '../master_repository.dart';

class MasterListScreen extends ConsumerWidget {
  const MasterListScreen({super.key, required this.kind});

  final MasterKind kind;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listing = ref.watch(masterListProvider(kind));
    final query = ref.watch(masterQueryProvider(kind));
    final canWrite = ref
        .watch(permissionsProvider)
        .contains(kind.writePermission);

    return AppShell(
      title: kind.plural,
      floatingActionButton: canWrite
          ? FloatingActionButton.extended(
              onPressed: () => context.push('/${kind.path}/new'),
              icon: const Icon(Icons.add),
              label: Text('New ${kind.singular.toLowerCase()}'),
            )
          : null,
      body: switch (listing) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.read(masterListProvider(kind).notifier).refresh(),
        ),
        AsyncData(:final value) => PagedListView<MasterRecord>(
          state: value,
          header: ListFilterBar(
            query: query,
            total: value.total,
            filters: ListFilters(
              sorts: SortOption.masters,
              choices: {
                if (kind == MasterKind.products)
                  'variant': ProductVariant.choice,
              },
            ),
            searchHint: kind == MasterKind.products
                ? 'Name or capacity, such as 5L…'
                : 'Search ${kind.plural.toLowerCase()}…',
            onChanged: (next) =>
                ref.read(masterQueryProvider(kind).notifier).update(next),
          ),
          filtered:
              query.search.isNotEmpty ||
              query.filterCount > 0 ||
              query.status != 'active',
          emptyTitle: 'No ${kind.plural.toLowerCase()} yet',
          emptyMessage: query.search.isNotEmpty
              ? 'Nothing matches "${query.search}".'
              : 'Create the first one with the button below.',
          onRefresh: () =>
              ref.read(masterListProvider(kind).notifier).refresh(),
          onLoadMore: () =>
              ref.read(masterListProvider(kind).notifier).loadMore(),
          itemBuilder: (context, record) => _MasterTile(
            kind: kind,
            record: record,
            onTap: () => context.push('/${kind.path}/${record.id}'),
          ),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _MasterTile extends StatelessWidget {
  const _MasterTile({
    required this.kind,
    required this.record,
    required this.onTap,
  });

  final MasterKind kind;
  final MasterRecord record;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final subtitle = _subtitle();

    return ListTile(
      onTap: onTap,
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
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
              decoration: BoxDecoration(
                color: theme.colorScheme.surfaceContainerHighest,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                'Inactive',
                style: theme.textTheme.labelSmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ),
        ],
      ),
      subtitle: subtitle == null ? null : Text(subtitle),
      trailing: record is Product
          ? Text(
              Money.formatPlain((record as Product).sellingPrice),
              style: const TextStyle(fontWeight: FontWeight.w600),
            )
          : const Icon(Icons.chevron_right),
    );
  }

  String? _subtitle() {
    final value = record;
    if (value is Product) {
      final parts = [
        if (value.size.isNotEmpty) value.size,
        if (value.variant != null) value.variant!.label,
        if (value.costPrice != null)
          'Cost ${Money.formatPlain(value.costPrice)}',
      ];
      return parts.isEmpty ? null : parts.join(' · ');
    }
    if (value is Party) {
      final parts = [
        if (value.phone.isNotEmpty) value.phone,
        if (value.city.isNotEmpty) value.city,
      ];
      return parts.isEmpty ? null : parts.join(' · ');
    }
    return null;
  }
}
