import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/main.dart';
import 'package:mobile/src/api/submission.dart';
import 'package:mobile/src/auth/auth_controller.dart';
import 'package:mobile/src/common/document.dart';
import 'package:mobile/src/common/record_documents.dart';
import 'package:mobile/src/common/share_file.dart';
import 'package:mobile/src/reports/reports_screen.dart';
import 'package:mobile/src/router.dart';
import 'package:mobile/src/sales/sales_models.dart';
import 'package:mobile/src/transactions/settlement.dart';
import 'package:mobile/src/transactions/transaction_models.dart';

import 'support/fake_server.dart';

/// Files made on the phone, from what the real server answered after the
/// fictional month in apps/api/test/acceptance.mjs.
void main() {
  final month = jsonDecode(
    File('test/support/month.json').readAsStringSync(),
  ) as Map<String, dynamic>;
  Map<String, dynamic> saved(String name) =>
      ((month['ids'] as Map)[name] as Map).cast<String, dynamic>();
  String text(SharedFile file) => utf8.decode(file.bytes);

  group('A CSV file', () {
    test('matches the web export, cell for cell', () {
      final file = csvFile(
        'x',
        ['A', 'B'],
        [
          ['say "hi"', '-5.00'],
          ['=1+1', null],
          ['+92 300', 7],
          ['-', '12.50'],
        ],
      );
      expect(file.name, 'x.csv');
      // The mark that has spreadsheets read names correctly.
      expect(file.bytes.sublist(0, 3), [0xef, 0xbb, 0xbf]);
      expect(
        text(file),
        '"A","B"\r\n"say ""hi""","-5.00"\r\n"\'=1+1",""\r\n'
        '"\'+92 300","7"\r\n"\'-","12.50"',
      );
    });
  });

  group('A document', () {
    test('carries the saved figures, number and party', () {
      final invoice = Invoice.fromJson(
        (month['/sales/invoices/${saved('sale')['id']}'] as Map)['data']
            as Map<String, dynamic>,
      );
      final document = invoiceDocument(invoice);
      expect(document.title, 'Sales invoice INV-2');
      expect(document.letterhead, Letterhead.issued);
      expect(document.issuedAs!.business, startsWith('Bismillah Plastics'));
      expect(document.summary.first, ('Customer', 'Chenab Stores'));
      expect(document.totals, contains(('Subtotal', 'PKR 80,000.00')));
      expect(document.totals, contains(('Discount', 'PKR 4,000.00')));
      expect(document.totals, contains(('Total', 'PKR 78,000.00')));
    });

    test('every kind of record can be drawn', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      const brand = IssuedAs('Bismillah Plastics\nLahore', '', 'Shukriya');
      final kinds = month['kinds'] as Map<String, dynamic>;
      for (final list in kinds.values) {
        final row = (((list as Map)['data'] as List).first as Map)
            .cast<String, dynamic>();
        final document = transactionDocument(Transaction.fromJson(row));
        for (final cells in document.rows) {
          expect(cells, hasLength(document.headers.length));
        }
        final bytes = await renderDocument(document, brand: brand);
        expect(ascii.decode(bytes.sublist(0, 5)), '%PDF-');
      }
      final receipt = Receipt.fromJson(
        ((month['/sales/receipts'] as Map)['data'] as List).first
            as Map<String, dynamic>,
      );
      expect(
        await renderDocument(receiptDocument(receipt), brand: brand),
        isNotEmpty,
      );
    });

    test('a long statement and names in Urdu are drawn', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      final bytes = await renderDocument(
        PrintableDocument(
          title: 'Customer ledger · چناب اسٹور',
          fileName: 'x',
          headers: const ['Date', 'Entry', 'Balance'],
          textColumns: 2,
          rows: [
            for (var i = 0; i < 1500; i++) ['2026-12-01', 'Till', '$i'],
          ],
        ),
        brand: const IssuedAs('بسم اللہ پلاسٹکس', ''),
      );
      expect(bytes.length, greaterThan(20000));
    });
  });

  group('Sharing', () {
    late FakeServer server;
    late List<SharedFile> shared;
    late ProviderContainer app;
    var broken = false;

    Future<void> open(WidgetTester tester, String path) async {
      shared = [];
      server = FakeServer((request) {
        if (request.path == '/erp/transactions') {
          return Reply(
            200,
            (month['kinds'] as Map)[request.query['kind']] as Object,
          );
        }
        return Reply(200, month[request.path]);
      });
      app = ProviderContainer(
        retry: (_, _) => null,
        overrides: [
          transportProvider.overrideWithValue(server),
          sessionStoreProvider.overrideWithValue(
            MemorySessionStore(signedIn()),
          ),
          submissionStoreProvider.overrideWithValue(MemorySubmissionStore()),
          fileSharerProvider.overrideWithValue((file, _) async {
            if (broken) throw StateError('no app can open this');
            shared.add(file);
          }),
        ],
      );
      addTearDown(app.dispose);
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: app,
          child: const BismillahCrmApp(),
        ),
      );
      await tester.pumpAndSettle();
      app.read(routerProvider).go(path);
      await tester.pumpAndSettle();
    }

    /// Lets work outside the test's fake clock, such as reading fonts, finish.
    Future<void> settle(WidgetTester tester) async {
      for (var i = 0; i < 40 && shared.isEmpty; i++) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 50)),
        );
        await tester.pump(const Duration(milliseconds: 50));
      }
      await tester.pump(const Duration(seconds: 1));
    }

    testWidgets('an invoice is handed over as a PDF', (tester) async {
      await open(tester, '/invoices/${saved('sale')['id']}');
      await tester.tap(find.byTooltip('Share or print invoice'));
      await settle(tester);
      expect(shared.single.name, 'INV-2.pdf');
      expect(shared.single.mime, 'application/pdf');
      // Issued with its own details, so today's are not asked for.
      expect(server.seen.any((r) => r.path == '/erp/settings'), isFalse);
    });

    testWidgets('a failure is said plainly and can be tried again', (
      tester,
    ) async {
      broken = true;
      addTearDown(() => broken = false);
      await open(tester, '/invoices/${saved('sale')['id']}');
      await tester.tap(find.byTooltip('Share or print invoice'));
      await settle(tester);
      expect(find.textContaining('could not be shared'), findsOneWidget);
      broken = false;
      await tester.tap(find.byTooltip('Share or print invoice'));
      await settle(tester);
      expect(shared, hasLength(1));
    });

    testWidgets('an export covers what the filters match', (tester) async {
      await open(tester, '/transactions/SUPPLIER_PAYMENT');
      await tester.tap(find.byTooltip('Export as CSV'));
      await settle(tester);
      final rows = text(shared.single).split('\r\n');
      final total =
          (((month['kinds'] as Map)['SUPPLIER_PAYMENT'] as Map)['meta']
              as Map)['total'];
      expect(rows, hasLength((total as int) + 1));
      expect(rows.first, startsWith('"Reference","Date","Party"'));
      expect(server.seen.last.query['pageSize'], '100');
      expect(server.seen.last.query['kind'], 'SUPPLIER_PAYMENT');
    });

    testWidgets('a statement ends on the balance the server gives', (
      tester,
    ) async {
      final cash = saved('cash')['id'];
      await open(tester, '/ledgers/accounts/$cash');
      final ledger = Ledger.fromJson(
        (month['/erp/ledgers/accounts/$cash'] as Map).cast(),
      );
      await tester.tap(find.byTooltip('Share'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Statement as CSV'));
      await settle(tester);
      final rows = text(shared.single).split('\r\n');
      expect(rows, hasLength(ledger.total + 1));
      expect(rows.last, contains('"${ledger.balance.toStringAsFixed(2)}"'));
      shared.clear();
      await tester.tap(find.byTooltip('Share'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Statement as PDF'));
      await settle(tester);
      expect(shared.single.name, 'accounts-statement.pdf');
    });

    testWidgets('the financial summary shows and shares the same figures', (
      tester,
    ) async {
      await open(tester, '/reports');
      app.read(reportGroupProvider.notifier).select(ReportGroup.financial);
      await tester.pumpAndSettle();
      expect(find.text('Net sales'), findsOneWidget);
      await tester.tap(find.byTooltip('Share or print summary'));
      await settle(tester);
      expect(shared.single.name, startsWith('financial-summary-'));
    });
  });

  testWidgets('filters chosen on the sheet reach the server', (tester) async {
    final server = FakeServer(
      (request) => request.path == '/erp/transactions'
          ? Reply(200, (month['kinds'] as Map)['SUPPLIER_PAYMENT'] as Object)
          : Reply(200, month[request.path]),
    );
    final app = ProviderContainer(
      retry: (_, _) => null,
      overrides: [
        transportProvider.overrideWithValue(server),
        sessionStoreProvider.overrideWithValue(MemorySessionStore(signedIn())),
        submissionStoreProvider.overrideWithValue(MemorySubmissionStore()),
      ],
    );
    addTearDown(app.dispose);
    await tester.pumpWidget(
      UncontrolledProviderScope(container: app, child: const BismillahCrmApp()),
    );
    await tester.pumpAndSettle();
    app.read(routerProvider).go('/transactions/SUPPLIER_PAYMENT');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Filter and sort'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Yesterday'));
    await tester.ensureVisible(find.text('Apply'));
    await tester.enterText(
      find.widgetWithText(TextField, 'Minimum PKR'),
      '500',
    );
    await tester.enterText(
      find.widgetWithText(TextField, 'Maximum PKR'),
      '100',
    );
    await tester.tap(find.text('Apply'));
    await tester.pumpAndSettle();
    expect(find.text('Enter at least the minimum.'), findsOneWidget);
    await tester.enterText(
      find.widgetWithText(TextField, 'Maximum PKR'),
      '900.50',
    );
    await tester.tap(find.text('Apply'));
    await tester.pumpAndSettle();
    final sent = server.seen.last.query;
    expect(sent['from'], sent['to']);
    expect(sent['minAmount'], '500');
    expect(sent['maxAmount'], '900.5');
    expect(find.text('Filters (3)'), findsOneWidget);
  });
}
