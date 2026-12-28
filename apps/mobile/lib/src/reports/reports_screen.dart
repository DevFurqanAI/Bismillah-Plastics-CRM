import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show ProviderListenable;
import 'package:go_router/go_router.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/business_date.dart';
import '../common/money.dart';
import '../common/paged_controller.dart';
import '../common/paged_query.dart';
import '../common/document.dart';
import '../common/record_documents.dart';
import '../common/share_file.dart';
import '../common/theme.dart';
import '../common/widgets/app_shell.dart';
import '../common/widgets/async_view.dart';
import '../common/widgets/list_filters.dart';
import '../common/widgets/paged_list.dart';
import '../common/widgets/period_chips.dart';
import '../dashboard/dashboard_models.dart';
import '../dashboard/dashboard_repository.dart';
import '../masters/master_models.dart';
import '../sales/sales_models.dart';

/// The financial summary, and the seven groupings the breakdown endpoint
/// supports.
enum ReportGroup {
  financial('', 'Financial and cash flow summary', true, true),
  customerSales('customer-sales', 'Sales by customer', true, true),
  productSales('product-sales', 'Sales by product', true, true),
  supplierPurchases('supplier-purchases', 'Purchases by supplier', true, true),
  productProduction('product-production', 'Production by product', false, true),
  employeeProduction(
    'employee-production',
    'Production by employee',
    false,
    true,
  ),
  customerBalances('customer-balances', 'Customer balances', true, false),
  supplierBalances('supplier-balances', 'Supplier balances', true, false);

  const ReportGroup(this.wire, this.label, this.isMoney, this.usesDateRange);

  final String wire;
  final String label;

  /// Balance and sales groupings return money; production returns quantities.
  final bool isMoney;

  /// Balance groupings are "as of" and ignore a start date.
  final bool usesDateRange;

  /// Can be narrowed to pure or recycled cans.
  bool get isProducts => this == productSales || this == productProduction;
}

class BreakdownRow {
  const BreakdownRow({
    required this.id,
    required this.name,
    required this.amount,
    this.net,
  });

  final String id;
  final String name;
  final Decimal amount;

  /// After invoice discounts and charges. Product sales only.
  final Decimal? net;

  factory BreakdownRow.fromJson(Map<String, dynamic> json) => BreakdownRow(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    amount: Money.parse(json['amount']),
    net: Money.parseNullable(json['net']),
  );
}

final reportGroupProvider =
    NotifierProvider<ReportGroupController, ReportGroup>(
      ReportGroupController.new,
    );

class ReportGroupController extends Notifier<ReportGroup> {
  @override
  ReportGroup build() => ReportGroup.customerSales;

  void select(ReportGroup group) => state = group;
}

final reportPresetProvider = NotifierProvider<ReportPresetController, Period>(
  ReportPresetController.new,
);

class ReportPresetController extends Notifier<Period> {
  @override
  Period build() => const Period(DatePreset.thisMonth);

  void select(Period period) => state = period;
}

/// Name search and order of the grouped reports.
final reportQueryProvider = NotifierProvider<ReportQueryController, ListQuery>(
  ReportQueryController.new,
);

class ReportQueryController extends Notifier<ListQuery> {
  @override
  ListQuery build() {
    ref.watch(accountProvider);
    return const ListQuery(sort: 'value', direction: 'desc');
  }

  void update(ListQuery query) => state = query;
}

ListFilters _reportFilters(ReportGroup group) => ListFilters(
  sorts: const [
    SortOption('Highest value first', 'value', 'desc'),
    SortOption('Name, A to Z', 'name', 'asc'),
  ],
  choices: {if (group.isProducts) 'variant': ProductVariant.choice},
);

final reportSummaryProvider = FutureProvider<DashboardSummary>(
  (ref) => ref
      .watch(dashboardRepositoryProvider)
      .summary(ref.watch(reportPresetProvider).range),
);

/// What the breakdown endpoint is asked for, besides the page.
Map<String, dynamic> _breakdownQuery(
  T Function<T>(ProviderListenable<T>) read,
) {
  final group = read(reportGroupProvider);
  final range = read(reportPresetProvider).range;
  final query = read(reportQueryProvider);
  return {
    'group': group.wire,
    'order': query.sort,
    if (query.search.isNotEmpty) 'search': query.search,
    if (group.isProducts) 'variant': ?query.filters['variant']?.value,
    // Balance groupings are "as of" the end date only.
    if (group.usesDateRange) 'from': range.from,
    'to': range.to,
  };
}

final breakdownProvider =
    AsyncNotifierProvider<BreakdownController, PagedState<BreakdownRow>>(
      BreakdownController.new,
    );

class BreakdownController extends PagedController<BreakdownRow> {
  @override
  void watchInputs() {
    ref.watch(accountClientProvider);
    ref.watch(reportGroupProvider);
    ref.watch(reportPresetProvider);
    ref.watch(reportQueryProvider);
  }

  @override
  Future<ApiPage<BreakdownRow>> fetch(int page) => ref
      .read(accountClientProvider)
      .client
      .page<BreakdownRow>(
        '/erp/reports/breakdown',
        BreakdownRow.fromJson,
        query: {
          ..._breakdownQuery(ref.read),
          'page': '$page',
          'pageSize': '50',
        },
      );
}

class ReportsScreen extends ConsumerWidget {
  const ReportsScreen({super.key});

  Future<SharedFile> _csv(WidgetRef ref) async {
    final group = ref.read(reportGroupProvider);
    final rows = await wholeList(
      ref.read(accountClientProvider).client,
      '/erp/reports/breakdown',
      _breakdownQuery(ref.read),
    );
    final products = group == ReportGroup.productSales;
    return csvFile(
      group.wire,
      [
        'Name',
        !group.isMoney
            ? 'Quantity'
            : products
            ? 'Gross (PKR)'
            : 'Amount (PKR)',
        if (products) 'Net (PKR)',
      ],
      [
        for (final row in rows)
          [row['name'], row['amount'], if (products) row['net']],
      ],
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final group = ref.watch(reportGroupProvider);
    final period = ref.watch(reportPresetProvider);

    return AppShell(
      title: 'Reports',
      actions: [
        IconButton(
          onPressed: () => context.push('/materials/report'),
          icon: const Icon(Icons.layers_outlined),
          tooltip: 'Material stock report',
        ),
        if (group == ReportGroup.financial)
          if (ref.watch(reportSummaryProvider) case AsyncData(:final value))
            ShareButton(
              files: {
                'Share or print summary': () =>
                    documentFile(ref, financialDocument(value, period.range)),
              },
            ),
        if (group != ReportGroup.financial)
          if (ref.watch(breakdownProvider) case AsyncData(:final value)
              when value.total > 0)
            ShareButton(files: {'Export as CSV': () => _csv(ref)}),
      ],
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
            child: DropdownButtonFormField<ReportGroup>(
              initialValue: group,
              isExpanded: true,
              decoration: const InputDecoration(
                labelText: 'Report',
                border: OutlineInputBorder(),
                isDense: true,
              ),
              items: [
                for (final option in ReportGroup.values)
                  DropdownMenuItem(value: option, child: Text(option.label)),
              ],
              onChanged: (value) {
                if (value != null) {
                  ref.read(reportGroupProvider.notifier).select(value);
                }
              },
            ),
          ),
          PeriodChips(
            value: period,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            labelOf: group.usesDateRange
                ? null
                : (label) => 'As of ${label.toLowerCase()}',
            onChanged: (next) =>
                ref.read(reportPresetProvider.notifier).select(next!),
          ),
          Expanded(
            child: group == ReportGroup.financial
                ? const _FinancialSummary()
                : const _BreakdownView(),
          ),
        ],
      ),
    );
  }
}

/// Totals, positions and cash flow, as the web's report shows them.
class _FinancialSummary extends ConsumerWidget {
  const _FinancialSummary();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    Widget row(String label, String value) => ListTile(
      dense: true,
      title: Text(label),
      trailing: Text(
        value,
        style: const TextStyle(
          fontWeight: FontWeight.w600,
          fontFeatures: tabularFigures,
        ),
      ),
    );
    return switch (ref.watch(reportSummaryProvider)) {
      AsyncError(:final error) => ErrorState(
        error: error,
        onRetry: () => ref.invalidate(reportSummaryProvider),
      ),
      AsyncData(:final value) => RefreshIndicator(
        onRefresh: () => ref.refresh(reportSummaryProvider.future),
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.only(bottom: 32),
          children: [
            for (final (label, amount) in financialFigures(value))
              row(label, amount),
            Padding(
              padding: const EdgeInsets.all(16),
              child: Text(
                financialBasis(value),
                style: theme.textTheme.bodySmall,
              ),
            ),
            if (value.cashFlow.isNotEmpty) ...[
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Text(
                  'Cash flow by posting type',
                  style: theme.textTheme.titleSmall,
                ),
              ),
              for (final item in value.cashFlow)
                row(ledgerLabel(item.label), Money.format(item.amount)),
            ],
          ],
        ),
      ),
      _ => const Center(child: CircularProgressIndicator()),
    };
  }
}

class _BreakdownView extends ConsumerWidget {
  const _BreakdownView();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final group = ref.watch(reportGroupProvider);
    final query = ref.watch(reportQueryProvider);
    return switch (ref.watch(breakdownProvider)) {
      AsyncError(:final error) => ErrorState(
        error: error,
        onRetry: () => ref.invalidate(breakdownProvider),
      ),
      AsyncData(:final value) => _Breakdown(
        state: value,
        group: group,
        query: query,
        onQuery: ref.read(reportQueryProvider.notifier).update,
        onRefresh: ref.read(breakdownProvider.notifier).refresh,
        onLoadMore: ref.read(breakdownProvider.notifier).loadMore,
      ),
      _ => const Center(child: CircularProgressIndicator()),
    };
  }
}

class _Breakdown extends StatelessWidget {
  const _Breakdown({
    required this.state,
    required this.group,
    required this.query,
    required this.onQuery,
    required this.onRefresh,
    required this.onLoadMore,
  });

  final PagedState<BreakdownRow> state;
  final ReportGroup group;
  final ListQuery query;
  final ValueChanged<ListQuery> onQuery;
  final Future<void> Function() onRefresh;
  final VoidCallback onLoadMore;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // Scale bars against the largest magnitude so negatives still read.
    final peak = state.items
        .map((row) => row.amount.abs())
        .fold(Decimal.zero, (a, b) => a > b ? a : b);

    return PagedListView<BreakdownRow>(
      state: state,
      onRefresh: onRefresh,
      onLoadMore: onLoadMore,
      filtered: query.search.isNotEmpty,
      emptyTitle: 'Nothing to report',
      emptyMessage: 'No ${group.label.toLowerCase()} for the selected period.',
      header: Column(
        children: [
          ListFilterBar(
            query: query,
            total: state.total,
            searchHint: 'Search name…',
            showStatusFilter: false,
            filters: _reportFilters(group),
            onChanged: onQuery,
          ),
          if (group == ReportGroup.productSales)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
              child: Text(
                'Gross is before invoice discounts and charges. Net shares '
                'those across each invoice’s products and matches total sales.',
                style: theme.textTheme.bodySmall,
              ),
            ),
        ],
      ),
      itemBuilder: (context, row) {
        final fraction = peak == Decimal.zero
            ? 0.0
            : (row.amount.abs() / peak).toDouble().clamp(0.0, 1.0);
        final negative = row.amount < Decimal.zero;

        return Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      row.name,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontWeight: FontWeight.w500),
                    ),
                  ),
                  Text(
                    group.isMoney
                        ? '${row.net == null ? '' : 'Gross '}'
                              '${Money.formatPlain(row.amount)}'
                        : '${row.amount}',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      color: negative ? theme.colorScheme.error : null,
                    ),
                  ),
                ],
              ),
              if (row.net != null)
                Text(
                  'Net ${Money.formatPlain(row.net)}',
                  style: theme.textTheme.bodySmall,
                ),
              const SizedBox(height: 6),
              ClipRRect(
                borderRadius: BorderRadius.circular(3),
                child: LinearProgressIndicator(
                  value: fraction,
                  minHeight: 6,
                  backgroundColor: theme.colorScheme.surfaceContainerHighest,
                  valueColor: AlwaysStoppedAnimation(
                    negative
                        ? theme.colorScheme.error
                        : theme.colorScheme.primary,
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}
