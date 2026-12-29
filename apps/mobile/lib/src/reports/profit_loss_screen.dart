import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../common/business_date.dart';
import '../common/document.dart';
import '../common/money.dart';
import '../common/record_documents.dart';
import '../common/share_file.dart';
import '../common/theme.dart';
import '../common/widgets/app_shell.dart';
import '../common/widgets/async_view.dart';
import '../common/widgets/period_chips.dart';
import '../dashboard/dashboard_models.dart';
import '../dashboard/dashboard_repository.dart';
import 'report_charts.dart';

/// Its own date range, independent of the dashboard's.
final profitPresetProvider = NotifierProvider<ProfitPresetController, Period>(
  ProfitPresetController.new,
);

class ProfitPresetController extends Notifier<Period> {
  @override
  Period build() => const Period(DatePreset.thisMonth);

  void select(Period period) => state = period;
}

final profitLossProvider = FutureProvider<DashboardSummary>((ref) {
  final preset = ref.watch(profitPresetProvider);
  return ref.watch(dashboardRepositoryProvider).summary(preset.range);
});

class ProfitLossScreen extends ConsumerWidget {
  const ProfitLossScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final summary = ref.watch(profitLossProvider);
    final preset = ref.watch(profitPresetProvider);

    return AppShell(
      title: 'Profit & loss',
      actions: [
        if (summary case AsyncData(:final value))
          ShareButton(
            files: {
              'Share or print statement': () =>
                  documentFile(ref, profitDocument(value, preset.range)),
            },
          ),
      ],
      body: Column(
        children: [
          PeriodChips(
            value: preset,
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
            onChanged: (next) =>
                ref.read(profitPresetProvider.notifier).select(next!),
          ),
          Expanded(
            child: switch (summary) {
              AsyncError(:final error) => ErrorState(
                error: error,
                onRetry: () => ref.invalidate(profitLossProvider),
              ),
              AsyncData(:final value) => RefreshIndicator(
                onRefresh: () async => ref.invalidate(profitLossProvider),
                child: _Statement(summary: value, range: preset.range),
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
  const _Statement({required this.summary, required this.range});

  final DashboardSummary summary;
  final DateRange range;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final financial = summary.financial;

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
      children: [
        Text(
          range.label,
          style: theme.textTheme.bodySmall?.copyWith(color: BrandColors.muted),
        ),
        const SizedBox(height: 16),

        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              children: [
                // Already after returns and discounts, so those are stated
                // below the statement and not deducted a second time.
                _line(context, 'Net sales', financial.sales),
                const Divider(height: 22),
                _line(
                  context,
                  'Estimated cost of goods sold',
                  financial.cogs,
                  negate: true,
                ),
                const Divider(height: 22),
                _line(
                  context,
                  'Estimated gross profit',
                  financial.gross,
                  strong: true,
                ),
                const Divider(height: 22),
                _line(
                  context,
                  'Estimated inventory loss',
                  financial.inventoryLoss,
                  negate: true,
                ),
                _line(
                  context,
                  'Operating expenses',
                  financial.expenses,
                  negate: true,
                ),
                const Divider(height: 22),
                _line(
                  context,
                  'Estimated net profit',
                  financial.net,
                  strong: true,
                ),
              ],
            ),
          ),
        ),

        if (summary.series.points.isNotEmpty) ...[
          const SizedBox(height: 12),
          SalesCostCard(series: summary.series),
          const SizedBox(height: 12),
          ProfitCard(series: summary.series),
        ],
        const SizedBox(height: 12),
        CostMixCard(financial: financial),
        if (summary.expenses.isNotEmpty) ...[
          const SizedBox(height: 12),
          ExpenseCard(rows: summary.expenses),
        ],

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
                    financial.cogs == null
                        ? 'Cost of goods sold cannot be calculated for this '
                              'period because at least one item sold has no '
                              'recorded unit cost. Gross and net profit are '
                              'withheld rather than shown as a misleading '
                              'figure. Enter cost prices on your products to '
                              'see them.'
                        : '${financial.uncostedLosses} stock loss entries '
                              'have no recorded cost, so the loss and net '
                              'profit are withheld. The known part is '
                              '${Money.format(financial.inventoryLossKnown)}. '
                              'Open the entry under Damaged stock to supply '
                              'its cost.',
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
          'Net sales are after ${Money.format(financial.returns)} of returns '
          'and reversals and ${Money.format(financial.discounts)} of discounts. '
          'Costs are the standard unit costs saved when each entry was posted. '
          'Inventory loss is damaged stock; do not enter it again as an '
          'expense.\n\n'
          'Purchases of ${Money.format(financial.purchases)} in this period are '
          'not deducted as such. Materials reach profit through the standard '
          'cost of what is sold.'
          '${(financial.billed ?? Decimal.zero) == Decimal.zero ? '' : ' Services and supplies on those bills, ${Money.format(financial.billed)}, are among the operating expenses.'}'
          '\n\nThis is an estimate from standard costs entered by hand, not an '
          'actual cost of production.',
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
