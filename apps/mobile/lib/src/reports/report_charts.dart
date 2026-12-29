import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';

import '../common/money.dart';
import '../common/widgets/charts.dart';
import '../dashboard/dashboard_models.dart';
import '../sales/sales_models.dart';

/// The charts the dashboard, reports and profit & loss share, matching the
/// web workspace's.
List<ChartPoint> _points(
  SummarySeries series,
  List<Decimal?> Function(SeriesPoint point) values,
) => [for (final p in series.points) ChartPoint(p.date, values(p))];

String _by(SummarySeries series) => series.monthly ? 'by month' : 'by day';

enum _Trend {
  sales('Sales', ChartInk.sales),
  purchases('Purchases', ChartInk.purchases),
  expenses('Expenses', ChartInk.expenses),
  production('Production', ChartInk.production);

  const _Trend(this.label, this.color);

  final String label;
  final Color color;

  Decimal of(SeriesPoint point) => switch (this) {
    sales => point.sales,
    purchases => point.purchases,
    expenses => point.expenses,
    production => point.production,
  };
}

class TrendCard extends StatefulWidget {
  const TrendCard({super.key, required this.series});

  final SummarySeries series;

  @override
  State<TrendCard> createState() => _TrendCardState();
}

class _TrendCardState extends State<TrendCard> {
  _Trend _trend = _Trend.sales;

  @override
  Widget build(BuildContext context) => ChartCard(
    title: 'Business trends ${_by(widget.series)}',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          spacing: 6,
          children: [
            for (final trend in _Trend.values)
              ChoiceChip(
                label: Text(trend.label),
                selected: trend == _trend,
                showCheckmark: false,
                visualDensity: VisualDensity.compact,
                onSelected: (_) => setState(() => _trend = trend),
              ),
          ],
        ),
        const SizedBox(height: 8),
        TimeChart(
          line: true,
          monthly: widget.series.monthly,
          points: _points(widget.series, (p) => [_trend.of(p)]),
          stacks: [
            [ChartMark(_trend.label, _trend.color)],
          ],
          format: _trend == _Trend.production
              ? (amount) => '$amount units'
              : Money.format,
          empty: 'No ${_trend.label.toLowerCase()} in this period.',
        ),
      ],
    ),
  );
}

class ProfitCard extends StatelessWidget {
  const ProfitCard({super.key, required this.series});

  final SummarySeries series;

  @override
  Widget build(BuildContext context) => ChartCard(
    title: 'Net profit estimate ${_by(series)}',
    child: TimeChart(
      bySign: true,
      monthly: series.monthly,
      points: _points(series, (p) => [p.net]),
      stacks: const [
        [ChartMark('Net profit', ChartInk.profit)],
      ],
      format: Money.format,
      empty: 'Profit will appear here after sales are posted.',
    ),
  );
}

class SalesCostCard extends StatelessWidget {
  const SalesCostCard({super.key, required this.series});

  final SummarySeries series;

  @override
  Widget build(BuildContext context) => ChartCard(
    title: 'Sales against costs ${_by(series)}',
    child: TimeChart(
      monthly: series.monthly,
      points: _points(
        series,
        (p) => [p.sales, p.cogs, p.expenses, p.inventoryLoss],
      ),
      stacks: const [
        [ChartMark('Net sales', ChartInk.sales)],
        [
          ChartMark('Cost of goods sold', ChartInk.cogs),
          ChartMark('Operating expenses', ChartInk.expenses),
          ChartMark('Inventory loss', ChartInk.loss),
        ],
      ],
      format: Money.format,
      empty: 'Sales and costs will appear here after posting.',
    ),
  );
}

class ActivityCard extends StatelessWidget {
  const ActivityCard({super.key, required this.series});

  final SummarySeries series;

  @override
  Widget build(BuildContext context) => ChartCard(
    title: 'Sales, purchases and expenses ${_by(series)}',
    child: TimeChart(
      monthly: series.monthly,
      points: _points(series, (p) => [p.sales, p.purchases, p.expenses]),
      stacks: const [
        [ChartMark('Net sales', ChartInk.sales)],
        [ChartMark('Purchases', ChartInk.purchases)],
        [ChartMark('Operating expenses', ChartInk.expenses)],
      ],
      format: Money.format,
      empty: 'Nothing was posted in this period.',
    ),
  );
}

class CostMixCard extends StatelessWidget {
  const CostMixCard({super.key, required this.financial});

  final FinancialSummary financial;

  @override
  Widget build(BuildContext context) {
    final cogs = financial.cogs, loss = financial.inventoryLoss;
    return ChartCard(
      title: 'Where the costs went',
      child: cogs == null || loss == null
          ? const ChartEmpty(
              'Unavailable while a sale or a stock loss in this period has no '
              'recorded cost.',
            )
          : DonutChart(
              slices: [
                (const ChartMark('Cost of goods sold', ChartInk.cogs), cogs),
                (
                  const ChartMark('Operating expenses', ChartInk.expenses),
                  financial.expenses,
                ),
                (const ChartMark('Inventory loss', ChartInk.loss), loss),
              ],
              format: Money.formatPlain,
              empty: 'No costs in this period.',
            ),
    );
  }
}

class ExpenseCard extends StatelessWidget {
  const ExpenseCard({super.key, required this.rows});

  final List<LabelledAmount> rows;

  @override
  Widget build(BuildContext context) => ChartCard(
    title: 'Expenses by category',
    child: AmountBars(
      rows: [for (final row in rows) (row.label, row.amount)],
      format: Money.formatPlain,
      color: ChartInk.expenses,
    ),
  );
}

/// Money in to the right, money out to the left. Transfers are left out.
class CashFlowCard extends StatelessWidget {
  const CashFlowCard({super.key, required this.rows});

  final List<LabelledAmount> rows;

  /// A ledger calls both of these "Payment received"; here they are two bars.
  static String _label(String kind) => switch (kind) {
    'CUSTOMER_RECEIPT' => 'Invoice receipts',
    'CUSTOMER_PAYMENT' => 'Customer payments',
    'SUPPLIER_PAYMENT' => 'Supplier payments',
    _ => ledgerLabel(kind),
  };

  @override
  Widget build(BuildContext context) => ChartCard(
    title: 'Money in and out',
    child: AmountBars(
      rows: [for (final row in rows) (_label(row.label), row.amount)],
      format: Money.formatPlain,
    ),
  );
}
