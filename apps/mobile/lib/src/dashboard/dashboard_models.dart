import 'package:decimal/decimal.dart';

import '../common/business_date.dart';
import '../common/money.dart';
import '../materials/material_models.dart';

/// Profit and loss for the selected range.
///
/// [cogs], [gross] and [net] are nullable by design: when any sold line lacks a
/// recorded unit cost the server returns null rather than a misleading figure.
/// Render that as "unavailable", never as zero.
class FinancialSummary {
  const FinancialSummary({
    required this.sales,
    required this.returns,
    required this.discounts,
    required this.purchases,
    required this.expenses,
    this.billed,
    required this.cogs,
    required this.gross,
    required this.net,
    required this.inventoryLoss,
    required this.inventoryLossKnown,
    required this.uncostedLosses,
  });

  /// After returns and discounts.
  final Decimal sales;
  final Decimal returns;
  final Decimal discounts;
  final Decimal purchases;
  final Decimal expenses;

  /// The part of [expenses] that came on purchase bills, as services.
  final Decimal? billed;
  final Decimal? cogs;
  final Decimal? gross;
  final Decimal? net;

  /// Damaged stock at its cost when recorded. Not part of [cogs] or
  /// [expenses]. Null when any of it has no recorded cost.
  final Decimal? inventoryLoss;
  final Decimal inventoryLossKnown;
  final int uncostedLosses;

  /// True when cost data is missing, so profit cannot be stated honestly.
  bool get profitUnavailable => net == null;

  factory FinancialSummary.fromJson(Map<String, dynamic> json) =>
      FinancialSummary(
        sales: Money.parse(json['sales']),
        returns: Money.parse(json['returns']),
        discounts: Money.parse(json['discounts']),
        purchases: Money.parse(json['purchases']),
        expenses: Money.parse(json['expenses']),
        billed: Money.parseNullable(json['billedExpenses']),
        cogs: Money.parseNullable(json['cogs']),
        gross: Money.parseNullable(json['gross']),
        net: Money.parseNullable(json['net']),
        inventoryLoss: Money.parseNullable(json['inventoryLoss']),
        inventoryLossKnown:
            Money.parseNullable(json['inventoryLossKnown']) ?? Decimal.zero,
        uncostedLosses: json['uncostedLosses'] as int? ?? 0,
      );
}

/// Balances at the close of [DashboardSummary.asOf], the end of the range.
class PositionSummary {
  const PositionSummary({
    required this.receivable,
    required this.payable,
    required this.customerCredits,
    required this.supplierAdvances,
    this.customerUnallocated,
    this.supplierUnallocated,
    required this.cash,
    required this.bank,
    required this.invoiceCount,
    required this.billCount,
  });

  final Decimal receivable;
  final Decimal payable;
  final Decimal customerCredits;
  final Decimal supplierAdvances;

  /// Payments and credits not yet set against a document.
  final Decimal? customerUnallocated;
  final Decimal? supplierUnallocated;
  final Decimal cash;
  final Decimal bank;

  /// Posted invoices not yet settled in full.
  final int invoiceCount;

  /// Posted purchase bills not yet settled in full.
  final int billCount;

  factory PositionSummary.fromJson(Map<String, dynamic> json) =>
      PositionSummary(
        receivable: Money.parse(json['receivable']),
        payable: Money.parse(json['payable']),
        customerCredits: Money.parse(json['customerCredits']),
        supplierAdvances: Money.parse(json['supplierAdvances']),
        customerUnallocated: Money.parseNullable(json['customerUnallocated']),
        supplierUnallocated: Money.parseNullable(json['supplierUnallocated']),
        cash: Money.parse(json['cash']),
        bank: Money.parse(json['bank']),
        invoiceCount: wholeNumber(json['invoiceCount']),
        billCount: wholeNumber(json['billCount']),
      );
}

class StockSummary {
  const StockSummary({
    required this.quantity,
    required this.tracked,
    required this.low,
    required this.valuation,
  });

  final int quantity;
  final int tracked;
  final int low;

  /// Null when an in-stock product has no cost price recorded.
  final Decimal? valuation;

  factory StockSummary.fromJson(Map<String, dynamic> json) => StockSummary(
    // Returned as a string from SQL aggregation, not a number.
    quantity: int.tryParse('${json['quantity'] ?? 0}') ?? 0,
    tracked: json['tracked'] as int? ?? 0,
    low: json['low'] as int? ?? 0,
    valuation: Money.parseNullable(json['valuation']),
  );
}

class LowStockItem {
  const LowStockItem({
    required this.id,
    required this.name,
    required this.quantity,
    required this.threshold,
  });

  final String id;
  final String name;
  final int quantity;
  final int threshold;

  factory LowStockItem.fromJson(Map<String, dynamic> json) => LowStockItem(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    quantity: wholeNumber(json['quantity']),
    threshold: wholeNumber(json['threshold']),
  );
}

/// A material at or below its threshold, in its own unit.
class LowMaterial {
  const LowMaterial(
    this.id,
    this.name,
    this.unit,
    this.quantity,
    this.threshold,
  );

  final String id;
  final String name;
  final MaterialUnit unit;
  final Decimal quantity;
  final Decimal threshold;

  factory LowMaterial.fromJson(Map<String, dynamic> json) => LowMaterial(
    json['id'] as String? ?? '',
    json['name'] as String? ?? '',
    MaterialUnit.fromWire(json['unit']),
    Money.parse(json['quantity']),
    Money.parse(json['threshold']),
  );
}

/// One day of activity for the trend chart.
class TrendPoint {
  const TrendPoint({
    required this.date,
    required this.sales,
    required this.purchases,
    required this.expenses,
    required this.production,
  });

  final String date;
  final Decimal sales;
  final Decimal purchases;
  final Decimal expenses;
  final int production;

  factory TrendPoint.fromJson(Map<String, dynamic> json) => TrendPoint(
    date: BusinessDate.parse(json['date'] as String?),
    sales: Money.parse(json['sales']),
    purchases: Money.parse(json['purchases']),
    expenses: Money.parse(json['expenses']),
    production: int.tryParse('${json['production'] ?? 0}') ?? 0,
  );
}

/// One day or month of the profit figures, for the charts.
///
/// A null cost or profit means the server could not work it out for that step.
class SeriesPoint {
  const SeriesPoint({
    required this.date,
    required this.sales,
    required this.purchases,
    required this.expenses,
    required this.production,
    this.cogs,
    this.inventoryLoss,
    this.net,
  });

  final String date;
  final Decimal sales;
  final Decimal purchases;
  final Decimal expenses;
  final Decimal production;
  final Decimal? cogs;
  final Decimal? inventoryLoss;
  final Decimal? net;

  factory SeriesPoint.fromJson(Map<String, dynamic> json) => SeriesPoint(
    date: BusinessDate.parse(json['date'] as String?),
    sales: Money.parse(json['sales']),
    purchases: Money.parse(json['purchases']),
    expenses: Money.parse(json['expenses']),
    production: Money.parse(json['production']),
    cogs: Money.parseNullable(json['cogs']),
    inventoryLoss: Money.parseNullable(json['inventoryLoss']),
    net: Money.parseNullable(json['net']),
  );
}

/// The figures over time. Empty when the server is older than this app.
class SummarySeries {
  const SummarySeries({this.monthly = false, this.points = const []});

  final bool monthly;
  final List<SeriesPoint> points;

  factory SummarySeries.fromJson(Map<String, dynamic> json) => SummarySeries(
    monthly: json['step'] == 'month',
    points: [
      for (final row in (json['points'] as List? ?? const []).whereType<Map>())
        SeriesPoint.fromJson(row.cast<String, dynamic>()),
    ],
  );
}

/// A labelled amount, used for the expense and cash-flow breakdowns.
class LabelledAmount {
  const LabelledAmount({required this.label, required this.amount});

  final String label;
  final Decimal amount;

  factory LabelledAmount.fromJson(Map<String, dynamic> json) => LabelledAmount(
    label: json['label'] as String? ?? '',
    amount: Money.parse(json['amount']),
  );
}

/// The whole GET /erp/reports/summary payload.
class DashboardSummary {
  const DashboardSummary({
    required this.asOf,
    required this.financial,
    required this.positions,
    required this.stock,
    required this.lowStock,
    this.lowMaterials = const [],
    required this.trend,
    this.series = const SummarySeries(),
    required this.expenses,
    required this.cashFlow,
  });

  /// The day whose close the balances and stock describe.
  final String asOf;
  final FinancialSummary financial;
  final PositionSummary positions;
  final StockSummary stock;
  final List<LowStockItem> lowStock;
  final List<LowMaterial> lowMaterials;
  final List<TrendPoint> trend;
  final SummarySeries series;
  final List<LabelledAmount> expenses;
  final List<LabelledAmount> cashFlow;

  /// True when the business has no activity at all, so the UI can show an
  /// honest empty state instead of a grid of zeroes.
  bool get isEmpty =>
      trend.isEmpty &&
      financial.sales == Decimal.zero &&
      financial.purchases == Decimal.zero &&
      positions.invoiceCount == 0 &&
      positions.billCount == 0 &&
      // A quiet day is not an empty business.
      positions.cash == Decimal.zero &&
      positions.bank == Decimal.zero &&
      positions.receivable == Decimal.zero &&
      positions.payable == Decimal.zero &&
      stock.quantity == 0;

  factory DashboardSummary.fromJson(Map<String, dynamic> json) {
    List<T> list<T>(String key, T Function(Map<String, dynamic>) parse) {
      final raw = json[key];
      if (raw is! List) return const [];
      return raw
          .whereType<Map>()
          .map((row) => parse(row.cast<String, dynamic>()))
          .toList();
    }

    Map<String, dynamic> section(String key) =>
        (json[key] as Map?)?.cast<String, dynamic>() ?? const {};

    return DashboardSummary(
      asOf: BusinessDate.parse(json['asOf'] as String?),
      financial: FinancialSummary.fromJson(section('financial')),
      positions: PositionSummary.fromJson(section('positions')),
      stock: StockSummary.fromJson(section('stock')),
      lowStock: list('lowStock', LowStockItem.fromJson),
      lowMaterials: list('lowMaterials', LowMaterial.fromJson),
      trend: list('trend', TrendPoint.fromJson),
      series: SummarySeries.fromJson(section('series')),
      expenses: list('expenses', LabelledAmount.fromJson),
      cashFlow: list('cashFlow', LabelledAmount.fromJson),
    );
  }
}
