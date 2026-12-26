import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../common/business_date.dart';
import '../common/money.dart';
import '../common/theme.dart';
import '../common/widgets/app_shell.dart';
import '../common/widgets/async_view.dart';
import '../dashboard/dashboard_models.dart';
import '../dashboard/dashboard_repository.dart';

/// Its own date range, independent of the dashboard's.
final profitPresetProvider =
    NotifierProvider<ProfitPresetController, DatePreset>(
      ProfitPresetController.new,
    );

class ProfitPresetController extends Notifier<DatePreset> {
  @override
  DatePreset build() => DatePreset.thisMonth;

  void select(DatePreset preset) => state = preset;
}

final profitLossProvider = FutureProvider<DashboardSummary>((ref) {
  final preset = ref.watch(profitPresetProvider);
  return ref
      .watch(dashboardRepositoryProvider)
      .summary(BusinessDate.rangeFor(preset));
});

class ProfitLossScreen extends ConsumerWidget {
  const ProfitLossScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final summary = ref.watch(profitLossProvider);
    final preset = ref.watch(profitPresetProvider);

    return AppShell(
      title: 'Profit & loss',
      body: Column(
        children: [
          SizedBox(
            height: 52,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
              children: [
                for (final option in DatePreset.values)
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(option.label),
                      selected: option == preset,
                      onSelected: (_) => ref
                          .read(profitPresetProvider.notifier)
                          .select(option),
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: switch (summary) {
              AsyncError(:final error) => ErrorState(
                error: error,
                onRetry: () => ref.invalidate(profitLossProvider),
              ),
              AsyncData(:final value) => RefreshIndicator(
                onRefresh: () async => ref.invalidate(profitLossProvider),
                child: _Statement(
                  financial: value.financial,
                  range: BusinessDate.rangeFor(preset),
                ),
              ),
              _ => const Center(child: CircularProgressIndicator()),
            },
          ),
        ],
      ),
    );
  }
}

class _Statement extends StatelessWidget {
  const _Statement({required this.financial, required this.range});

  final FinancialSummary financial;
  final DateRange range;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
      children: [
        Text(
          '${range.from} to ${range.to}',
          style: theme.textTheme.bodySmall?.copyWith(color: BrandColors.muted),
        ),
        const SizedBox(height: 16),

        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              children: [
                _line(context, 'Sales revenue', financial.sales),
                _line(
                  context,
                  'Less: returns',
                  financial.returns,
                  negate: true,
                ),
                _line(
                  context,
                  'Less: discounts',
                  financial.discounts,
                  negate: true,
                ),
                const Divider(height: 22),
                _line(
                  context,
                  'Cost of goods sold',
                  financial.cogs,
                  negate: true,
                ),
                const Divider(height: 22),
                _line(context, 'Gross profit', financial.gross, strong: true),
                const Divider(height: 22),
                _line(
                  context,
                  'Operating expenses',
                  financial.expenses,
                  negate: true,
                ),
                const Divider(height: 22),
                _line(context, 'Net profit', financial.net, strong: true),
              ],
            ),
          ),
        ),

        if (financial.profitUnavailable) ...[
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: BrandColors.warningTint,
              borderRadius: BorderRadius.circular(BrandColors.radius),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Icon(
                  Icons.info_outline,
                  size: 18,
                  color: BrandColors.warning,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'Cost of goods sold cannot be calculated for this period '
                    'because at least one item sold has no recorded unit cost. '
                    'Gross and net profit are withheld rather than shown as a '
                    'misleading figure. Enter cost prices on your products to '
                    'see them.',
                    style: TextStyle(
                      fontSize: 12.5,
                      color: BrandColors.warning,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],

        const SizedBox(height: 16),
        Text(
          'Purchases of ${Money.format(financial.purchases)} in this period are '
          'stock, not an expense. They reach profit through cost of goods sold '
          'as the stock is sold.',
          style: theme.textTheme.bodySmall?.copyWith(color: BrandColors.muted),
        ),
      ],
    );
  }

  Widget _line(
    BuildContext context,
    String label,
    Decimal? amount, {
    bool negate = false,
    bool strong = false,
  }) {
    final theme = Theme.of(context);
    final unavailable = amount == null;
    final negative = !unavailable && amount < Decimal.zero;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: strong
                  ? const TextStyle(fontWeight: FontWeight.w600)
                  : theme.textTheme.bodyMedium,
            ),
          ),
          Text(
            unavailable
                ? 'Unavailable'
                : '${negate && amount != Decimal.zero ? '(' : ''}'
                      '${Money.formatPlain(amount)}'
                      '${negate && amount != Decimal.zero ? ')' : ''}',
            style: TextStyle(
              fontFeatures: tabularFigures,
              fontWeight: strong ? FontWeight.w700 : FontWeight.w500,
              fontSize: strong ? 15 : 14,
              fontStyle: unavailable ? FontStyle.italic : FontStyle.normal,
              color: unavailable
                  ? BrandColors.muted
                  : negative
                  ? BrandColors.danger
                  : BrandColors.ink,
            ),
          ),
        ],
      ),
    );
  }
}
