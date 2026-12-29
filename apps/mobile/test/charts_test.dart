import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/common/theme.dart';
import 'package:mobile/src/common/widgets/charts.dart';
import 'package:mobile/src/dashboard/dashboard_models.dart';
import 'package:mobile/src/reports/report_charts.dart';

Map<String, dynamic> _month(int month, String sales, String? net) => {
  'date': '2026-${'$month'.padLeft(2, '0')}-01',
  'sales': sales,
  'purchases': '1200000.00',
  'expenses': '900000.00',
  'production': '21000',
  'cogs': net == null ? null : '1800000.00',
  'inventoryLoss': '2500.00',
  'net': net,
};

final _series = SummarySeries.fromJson({
  'step': 'month',
  'points': [
    _month(1, '3700000.00', '997500.00'),
    _month(2, '2400000.00', '-302500.00'),
    _month(3, '2600000.00', null),
  ],
});

Future<void> _show(WidgetTester tester, Widget child, {double text = 1}) async {
  tester.view.physicalSize = const Size(360, 780);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      theme: buildAppTheme(),
      home: MediaQuery(
        data: MediaQueryData(textScaler: TextScaler.linear(text)),
        child: Scaffold(body: SingleChildScrollView(child: child)),
      ),
    ),
  );
}

void main() {
  test('the axis covers the data in round steps and includes zero', () {
    expect(axisTicks(0, 3700000), [0, 1e6, 2e6, 3e6, 4e6]);
    final mixed = axisTicks(-302500, 997500);
    expect(mixed, contains(0));
    expect(mixed.first, lessThanOrEqualTo(-302500));
    expect(mixed.last, greaterThanOrEqualTo(997500));
    expect(axisTicks(-5, -1).last, 0);
  });

  test('an older server sends no series, which is no charts, not an error', () {
    expect(SummarySeries.fromJson(const {}).points, isEmpty);
  });

  testWidgets('touching a month reads out its exact figures', (tester) async {
    await _show(tester, ProfitCard(series: _series));
    // The latest month is shown until one is touched, and its unknown cost is
    // not passed off as zero.
    expect(find.text('Mar 2026'), findsOneWidget);
    expect(find.text('Unavailable'), findsOneWidget);

    final chart = tester.getRect(find.byType(CustomPaint).last);
    await tester.tapAt(Offset(chart.left + 60, chart.top + 60));
    await tester.pump();
    expect(find.text('Jan 2026'), findsOneWidget);
    expect(find.text('PKR 997,500.00'), findsOneWidget);
  });

  for (final text in [1.0, 2.0]) {
    testWidgets('every chart fits a small phone at ${text}x text', (
      tester,
    ) async {
      final rows = [
        LabelledAmount(
          label: 'CUSTOMER_RECEIPT',
          amount: Decimal.parse('38570083.95'),
        ),
        LabelledAmount(
          label: 'SUPPLIER_PAYMENT',
          amount: Decimal.parse('-27392129.60'),
        ),
      ];
      await _show(
        tester,
        text: text,
        Column(
          children: [
            TrendCard(series: _series),
            ProfitCard(series: _series),
            SalesCostCard(series: _series),
            ActivityCard(series: _series),
            CashFlowCard(rows: rows),
            ExpenseCard(rows: rows),
          ],
        ),
      );
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('Production').first);
      await tester.pump();
      expect(find.text('21000 units'), findsOneWidget);
    });
  }
}
