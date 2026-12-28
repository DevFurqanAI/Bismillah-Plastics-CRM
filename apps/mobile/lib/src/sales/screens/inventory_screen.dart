import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../auth/auth_controller.dart';
import '../../common/business_date.dart';
import '../../common/widgets/app_shell.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/list_filters.dart';
import '../../common/widgets/paged_list.dart';
import '../../common/widgets/period_chips.dart';
import '../../masters/master_models.dart';
import '../sales_models.dart';
import '../sales_repository.dart';

class InventoryScreen extends ConsumerWidget {
  const InventoryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listing = ref.watch(stockListProvider);
    final query = ref.watch(stockQueryProvider);

    final canWrite = ref.watch(permissionsProvider).contains('stock.write');

    return AppShell(
      title: 'Inventory',
      actions: [
        PopupMenuButton<String>(
          tooltip: 'Stock records',
          onSelected: (route) => context.push(route),
          itemBuilder: (_) => [
            const PopupMenuItem(value: '/materials', child: Text('Materials')),
            const PopupMenuItem(
              value: '/transactions/ADJUSTMENT',
              child: Text('Stock adjustments'),
            ),
            const PopupMenuItem(
              value: '/transactions/DAMAGE',
              child: Text('Damaged stock'),
            ),
            if (canWrite)
              const PopupMenuItem(
                value: '/inventory/opening',
                child: Text('Record opening stock'),
              ),
          ],
        ),
      ],
      body: switch (listing) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.read(stockListProvider.notifier).refresh(),
        ),
        AsyncData(:final value) => PagedListView<StockLevel>(
          state: value,
          header: ListFilterBar(
            query: query,
            total: value.total,
            filters: ListFilters(
              sorts: SortOption.names,
              choices: {'variant': ProductVariant.choice},
            ),
            searchHint: 'Name or capacity, such as 5L…',
            onChanged: (next) =>
                ref.read(stockQueryProvider.notifier).update(next),
          ),
          filtered:
              query.search.isNotEmpty ||
              query.filterCount > 0 ||
              query.status != 'active',
          emptyTitle: 'No products tracked',
          // Inventory follows the product list and has no create action of its
          // own, so point at the place a product is actually added.
          emptyMessage:
              'Stock appears here once a product exists. Add one '
              'from Products.',
          emptyAction: FilledButton.tonal(
            onPressed: () => context.push('/products'),
            child: const Text('Go to products'),
          ),
          onRefresh: () => ref.read(stockListProvider.notifier).refresh(),
          onLoadMore: () => ref.read(stockListProvider.notifier).loadMore(),
          itemBuilder: (context, level) => _StockTile(level: level),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _StockTile extends StatelessWidget {
  const _StockTile({required this.level});

  final StockLevel level;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ListTile(
      onTap: () => showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (_) => _MovementsSheet(level: level),
      ),
      title: Text(
        level.name,
        overflow: TextOverflow.ellipsis,
        style: const TextStyle(fontWeight: FontWeight.w500),
      ),
      subtitle: Text(
        [
          if (level.isLow) 'Low',
          if (level.size.isNotEmpty) level.size,
          if (level.variant != null) level.variant!.label,
          level.lowStockThreshold == null
              ? 'No low-stock alert set'
              : 'Alert at ${level.lowStockThreshold}',
        ].join(' · '),
      ),
      trailing: Text(
        '${level.quantity}',
        style: TextStyle(
          fontWeight: FontWeight.w700,
          fontSize: 16,
          color: level.isLow ? scheme.error : null,
        ),
      ),
    );
  }
}

/// Recent stock movements for one product.
class _MovementsSheet extends ConsumerWidget {
  const _MovementsSheet({required this.level});

  final StockLevel level;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final movements = ref.watch(movementsProvider(level.id));
    final period = ref.watch(movementPeriodProvider(level.id));
    final theme = Theme.of(context);

    return SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.7,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: Row(
              children: [
                Expanded(
                  child: Text(level.name, style: theme.textTheme.titleMedium),
                ),
                Text(
                  '${level.quantity} in stock',
                  style: theme.textTheme.bodySmall,
                ),
              ],
            ),
          ),
          PeriodChips(
            value: period,
            allowAll: true,
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            onChanged: ref
                .read(movementPeriodProvider(level.id).notifier)
                .select,
          ),
          const Divider(height: 1),
          Expanded(
            child: switch (movements) {
              AsyncError(:final error) => ErrorState(
                error: error,
                onRetry: () => ref.invalidate(movementsProvider(level.id)),
              ),
              AsyncData(:final value) => PagedListView<StockMovement>(
                state: value,
                filtered: period != null,
                emptyTitle: 'No movements yet',
                emptyMessage: 'Stock changes will appear here.',
                onRefresh: ref
                    .read(movementsProvider(level.id).notifier)
                    .refresh,
                onLoadMore: ref
                    .read(movementsProvider(level.id).notifier)
                    .loadMore,
                itemBuilder: (context, movement) {
                  final adds = movement.quantity > 0;
                  final route = movement.sourceRoute;
                  return ListTile(
                    dense: true,
                    title: Text(_label(movement.kind)),
                    subtitle: Text(
                      [
                        BusinessDate.display(movement.date),
                        if (movement.actorName != null) movement.actorName!,
                        if (movement.notes.isNotEmpty) movement.notes,
                      ].join(' · '),
                    ),
                    onTap: route == null
                        ? null
                        : () {
                            Navigator.pop(context);
                            context.push(route);
                          },
                    trailing: Text(
                      '${adds ? '+' : ''}${movement.quantity}'
                      '${movement.cansPerBundle == null ? '' : ' bundles of ${movement.cansPerBundle}'}',
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        color: adds
                            ? theme.colorScheme.primary
                            : theme.colorScheme.error,
                      ),
                    ),
                  );
                },
              ),
              _ => const Center(child: CircularProgressIndicator()),
            },
          ),
        ],
      ),
    );
  }

  static String _label(String kind) => switch (kind) {
    'OPENING' => 'Opening stock',
    'PURCHASE' => 'Purchase received',
    'SALE' => 'Sold',
    'SALE_RETURN' => 'Returned from sale',
    'PRODUCTION' => 'Produced',
    'ADJUSTMENT' => 'Adjustment',
    'DAMAGE' => 'Damaged',
    'PURCHASE_RETURN' => 'Returned to supplier',
    'REVERSAL' => 'Reversal',
    _ => kind,
  };
}
