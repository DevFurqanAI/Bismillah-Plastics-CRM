import 'dart:convert';
import 'dart:io';

import 'package:decimal/decimal.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/common/business_date.dart';
import 'package:mobile/src/common/money.dart';
import 'package:mobile/src/dashboard/dashboard_models.dart';

/// Captured verbatim from GET /erp/reports/summary on a live server.
const _capturedSummary = {
  'financial': {
    'sales': '5200.00',
    'returns': '0',
    'discounts': '200.00',
    'purchases': '0',
    'expenses': '0',
    'cogs': '3726.00',
    'gross': '1474.00',
    'net': '1474.00',
  },
  'positions': {
    'receivable': '2200.00',
    'payable': '0',
    'customerCredits': '0',
    'supplierAdvances': '0',
    'invoiceCount': 1,
    'billCount': 0,
    'cash': '53000.00',
    'bank': '0',
  },
  'stock': {'quantity': '188', 'tracked': 1, 'low': 0, 'valuation': '58374.00'},
  'lowStock': [],
  'trend': [
    {
      'date': '2026-12-26',
      'sales': '5200.00',
      'purchases': '0',
      'expenses': '0',
      'production': '0',
    },
  ],
  'expenses': [],
  'cashFlow': [
    {'label': 'CUSTOMER_RECEIPT', 'amount': '3000.00'},
  ],
};

void main() {
  group('Money', () {
    test('treats trimmed and padded amounts as the same value', () {
      // The API is not consistent: ORM fields return "450", SQL-computed
      // fields return "450.00". Both must parse to the same amount.
      expect(Money.parse('450'), Money.parse('450.00'));
      expect(Money.parse('310.5'), Money.parse('310.50'));
    });

    test('keeps exact precision where a double would drift', () {
      final total = Money.parse('0.1') + Money.parse('0.2');
      expect(total, Decimal.parse('0.3'));
      expect(total.toString(), '0.3');
    });

    test('distinguishes an unavailable figure from zero', () {
      expect(Money.parseNullable(null), isNull);
      expect(Money.parseNullable('0'), Decimal.zero);

      expect(Money.format(null), 'Unavailable');
      expect(Money.format(Decimal.zero), 'PKR 0.00');
    });

    test('formats exactly as the web workspace does', () {
      // Must match formatPkr in apps/web/src/features/masters/master-model.ts
      // so the same amount reads identically in both apps.
      expect(Money.format(Money.parse('5200')), 'PKR 5,200.00');
      expect(Money.format(Money.parse('310.5')), 'PKR 310.50');
      expect(Money.format(Money.parse('0')), 'PKR 0.00');
      expect(Money.format(Money.parse('1234567.89')), 'PKR 1,234,567.89');
      expect(Money.format(Money.parse('-2000.00')), 'PKR -2,000.00');
      // Grouping starts only above three digits.
      expect(Money.format(Money.parse('999')), 'PKR 999.00');
      expect(Money.format(Money.parse('1000')), 'PKR 1,000.00');
      // Requests must carry no separators.
      expect(Money.toRequest(Money.parse('5200')), '5200.00');
    });

    test('formats large amounts without going through a double', () {
      // A double cannot hold this exactly; the string formatter must.
      expect(
        Money.format(Money.parse('123456789012.34')),
        'PKR 123,456,789,012.34',
      );
    });

    test('does not abbreviate, matching the web', () {
      expect(Money.formatCompact(Money.parse('5200')), 'PKR 5,200.00');
    });

    test('agrees with the web on every shared example', () {
      final shared = jsonDecode(
        File('../../fixtures/money.json').readAsStringSync(),
      ) as Map<String, dynamic>;
      (shared['shown'] as Map<String, dynamic>).forEach((wire, shown) {
        expect(Money.format(Money.parse(wire)), shown, reason: wire);
      });
      expect(Money.format(null), shared['unavailable']);
      // These used to become zero (FIN-10).
      for (final bad in shared['refused'] as List) {
        expect(() => Money.parse(bad), throwsA(anything), reason: '"$bad"');
      }
    });
  });

  group('BusinessDate', () {
    test('normalises both date forms the API returns', () {
      // SQL-computed rows return the plain form.
      expect(BusinessDate.parse('2026-12-26'), '2026-12-26');
      // ORM-backed records serialise to UTC midnight.
      expect(BusinessDate.parse('2026-12-26T00:00:00.000Z'), '2026-12-26');
      expect(BusinessDate.parse(null), '');
    });

    test('shows 01 Jan 2027, as the web workspace does', () {
      // The web renders business dates with its showDay helper, so the two
      // apps must not disagree on how a date looks.
      expect(BusinessDate.display('2026-12-26T00:00:00.000Z'), '26 Dec 2026');
      expect(BusinessDate.display('2027-01-01'), '01 Jan 2027');
      expect(BusinessDate.display(null), '—');
      expect(
        BusinessDate.moment(DateTime.utc(2026, 12, 31, 20, 5)),
        '01 Jan 2027, 01:05',
      );
      for (final typed in ['1 Jan 2027', '01/01/2027', '01 january 2027']) {
        expect(BusinessDate.read(typed), DateTime(2027), reason: typed);
      }
      for (final typed in ['31 Feb 2027', '2027', '1 Foo 2027', '']) {
        expect(BusinessDate.read(typed), isNull, reason: typed);
      }
    });

    test('resolves presets to inclusive ranges ending today', () {
      final today = BusinessDate.today();
      expect(RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(today), isTrue);

      for (final preset in DatePreset.values) {
        final range = BusinessDate.rangeFor(preset);
        if (preset != DatePreset.yesterday) {
          expect(range.to, today, reason: '${preset.label} should end today');
        }
        expect(
          range.from.compareTo(range.to) <= 0,
          isTrue,
          reason: '${preset.label} start must not follow its end',
        );
      }

      expect(BusinessDate.rangeFor(DatePreset.today).from, today);
      final yesterday = BusinessDate.rangeFor(DatePreset.yesterday);
      expect(yesterday.from, yesterday.to);
      expect(
        DateTime.parse('${today}T00:00:00Z')
            .difference(DateTime.parse('${yesterday.to}T00:00:00Z')),
        const Duration(days: 1),
      );
      expect(
        BusinessDate.rangeFor(DatePreset.thisYear).from.endsWith('-01-01'),
        isTrue,
      );
      expect(
        BusinessDate.rangeFor(DatePreset.thisMonth).from.endsWith('-01'),
        isTrue,
      );
    });
  });

  group('DashboardSummary', () {
    test('parses the captured server payload', () {
      final summary = DashboardSummary.fromJson(_capturedSummary);

      expect(summary.financial.sales, Decimal.parse('5200.00'));
      expect(summary.financial.net, Decimal.parse('1474.00'));
      expect(summary.financial.profitUnavailable, isFalse);

      expect(summary.positions.receivable, Decimal.parse('2200.00'));
      expect(summary.positions.invoiceCount, 1);
      expect(summary.positions.cash, Decimal.parse('53000.00'));

      // quantity arrives as a string from SQL aggregation, not a number.
      expect(summary.stock.quantity, 188);
      expect(summary.stock.valuation, Decimal.parse('58374.00'));

      expect(summary.trend.single.date, '2026-12-26');
      expect(summary.cashFlow.single.label, 'CUSTOMER_RECEIPT');
      expect(summary.isEmpty, isFalse);
    });

    test('reports profit as unavailable when cost data is missing', () {
      final payload = Map<String, dynamic>.from(_capturedSummary);
      payload['financial'] = {
        ...(_capturedSummary['financial']! as Map),
        'cogs': null,
        'gross': null,
        'net': null,
      };

      final summary = DashboardSummary.fromJson(payload);

      // Must stay null so the UI can say "unavailable" rather than showing 0.
      expect(summary.financial.net, isNull);
      expect(summary.financial.gross, isNull);
      expect(summary.financial.profitUnavailable, isTrue);
      // Figures that do not depend on cost are still present.
      expect(summary.financial.sales, Decimal.parse('5200.00'));
    });

    test('detects a genuinely empty business for the empty state', () {
      const nothing = {
        'sales': '0',
        'returns': '0',
        'discounts': '0',
        'purchases': '0',
        'expenses': '0',
      };
      final summary = DashboardSummary.fromJson({
        'asOf': '2026-12-27',
        'financial': nothing,
        'positions': {
          'receivable': '0',
          'payable': '0',
          'customerCredits': '0',
          'supplierAdvances': '0',
          'cash': '0',
          'bank': '0',
          'invoiceCount': 0,
          'billCount': 0,
        },
        'stock': {'quantity': '0', 'tracked': 0, 'low': 0},
        'lowStock': <Object>[],
        'trend': <Object>[],
        'expenses': <Object>[],
        'cashFlow': <Object>[],
      });

      expect(summary.isEmpty, isTrue);
    });

    test('refuses a summary with missing figures', () {
      // A dashboard of invented zeroes reads as a business with no money.
      expect(() => DashboardSummary.fromJson(const {}), throwsA(anything));
    });
  });
}
