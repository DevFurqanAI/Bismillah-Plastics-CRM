import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/business_date.dart';
import '../common/money.dart';
import '../common/widgets/app_shell.dart';
import '../common/widgets/async_view.dart';

/// The seven groupings the breakdown endpoint supports.
enum ReportGroup {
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
}

class BreakdownRow {
  const BreakdownRow({
    required this.id,
    required this.name,
    required this.amount,
  });

  final String id;
  final String name;
  final Decimal amount;

  factory BreakdownRow.fromJson(Map<String, dynamic> json) => BreakdownRow(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    amount: Money.parse(json['amount'] as String?),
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

final reportPresetProvider =
    NotifierProvider<ReportPresetController, DatePreset>(
      ReportPresetController.new,
    );

class ReportPresetController extends Notifier<DatePreset> {
  @override
  DatePreset build() => DatePreset.thisMonth;

  void select(DatePreset preset) => state = preset;
}

final breakdownProvider = FutureProvider<ApiPage<BreakdownRow>>((ref) async {
  final group = ref.watch(reportGroupProvider);
  final preset = ref.watch(reportPresetProvider);
  final range = BusinessDate.rangeFor(preset);

  return ref
      .watch(apiClientProvider)
      .page<BreakdownRow>(
        '/erp/reports/breakdown',
        BreakdownRow.fromJson,
        query: {
          'group': group.wire,
          'page': '1',
          'pageSize': '50',
          'order': 'value',
          // Balance groupings are "as of" the end date only.
          if (group.usesDateRange) 'from': range.from,
          'to': range.to,
        },
      );
});

class ReportsScreen extends ConsumerWidget {
  const ReportsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final group = ref.watch(reportGroupProvider);
    final preset = ref.watch(reportPresetProvider);
    final rows = ref.watch(breakdownProvider);

    return AppShell(
      title: 'Reports',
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
          SizedBox(
            height: 48,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              children: [
                for (final option in DatePreset.values)
                  Padding(
                    padding: const EdgeInsets.only(right: 8, top: 4),
                    child: ChoiceChip(
                      label: Text(
                        group.usesDateRange
                            ? option.label
                            : 'As of ${option.label.toLowerCase()}',
                      ),
                      selected: option == preset,
                      onSelected: (_) => ref
                          .read(reportPresetProvider.notifier)
                          .select(option),
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: switch (rows) {
              AsyncError(:final error) => ErrorState(
                error: error,
                onRetry: () => ref.invalidate(breakdownProvider),
              ),
              AsyncData(:final value) when value.data.isEmpty => EmptyState(
                title: 'Nothing to report',
                message:
                    'No ${group.label.toLowerCase()} for the selected period.',
                icon: Icons.insights_outlined,
              ),
              AsyncData(:final value) => RefreshIndicator(
                onRefresh: () async => ref.invalidate(breakdownProvider),
                child: _Breakdown(rows: value.data, group: group),
              ),
              _ => const Center(child: CircularProgressIndicator()),
            },
          ),
        ],
      ),
    );
  }
}

class _Breakdown extends StatelessWidget {
  const _Breakdown({required this.rows, required this.group});

  final List<BreakdownRow> rows;
  final ReportGroup group;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // Scale bars against the largest magnitude so negatives still read.
    final peak = rows
        .map((row) => row.amount.abs())
        .fold(Decimal.zero, (a, b) => a > b ? a : b);

    return ListView.builder(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
      itemCount: rows.length,
      itemBuilder: (context, index) {
        final row = rows[index];
        final fraction = peak == Decimal.zero
            ? 0.0
            : (row.amount.abs() / peak).toDouble().clamp(0.0, 1.0);
        final negative = row.amount < Decimal.zero;

        return Padding(
          padding: const EdgeInsets.only(bottom: 14),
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
                        ? Money.formatPlain(row.amount)
                        : '${row.amount}',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      color: negative ? theme.colorScheme.error : null,
                    ),
                  ),
                ],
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
