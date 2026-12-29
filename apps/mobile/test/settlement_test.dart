import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/api/submission.dart';
import 'package:mobile/src/auth/auth_controller.dart';
import 'package:mobile/src/dashboard/dashboard_models.dart';
import 'package:mobile/src/reports/profit_loss_screen.dart';
import 'package:mobile/src/sales/sales_models.dart';
import 'package:mobile/src/sales/sales_repository.dart';
import 'package:mobile/src/sales/screens/invoice_detail_screen.dart';
import 'package:mobile/src/sales/screens/ledger_screen.dart';
import 'package:mobile/src/transactions/screens/transaction_detail_screen.dart';
import 'package:mobile/src/transactions/transaction_models.dart';

import 'support/fake_server.dart';

/// Allocation, returns, refunds and openings as the phone presents them. The
/// arithmetic is the server's and is checked in the API suite.
const invoiceId = '11111111-1111-4111-8111-111111111111';
const otherId = '11111111-1111-4111-8111-111111111112';
const paymentId = '44444444-4444-4444-8444-444444444444';
const customerId = '22222222-2222-4222-8222-222222222222';
const lineId = '55555555-5555-4555-8555-555555555555';
const account = {
  'id': '33333333-3333-4333-8333-333333333333',
  'name': 'Counter cash',
  'kind': 'CASH',
  'details': '',
  'openingBalance': '0',
  'openingDate': '2026-01-01T00:00:00.000Z',
  'isActive': true,
  'revision': 1,
  'balance': '0',
};

Map<String, dynamic> invoice({
  String credited = '0',
  String received = '100',
  String? returnStatus = 'NONE',
}) => {
  'id': invoiceId,
  'number': 5,
  'customerId': customerId,
  'customerName': 'Fictional Traders',
  'date': '2026-12-26T00:00:00.000Z',
  'state': 'POSTED',
  'subtotal': '100',
  'discount': '0',
  'charges': '0',
  'total': '100',
  'received': received,
  'credited': credited,
  'notes': '',
  'lines': [
    {
      'id': lineId,
      'productId': 'p',
      'productName': 'Can',
      'quantity': 4,
      'returned': 1,
      'rate': '25',
      'total': '100',
      'unitCost': '10',
      'cansPerBundle': null,
    },
  ],
  'receipts': <Object>[],
  'returns': <Object>[],
  'allocations': <Object>[],
  'reversesId': null,
  'reversal': null,
  'returnStatus': returnStatus,
  'acceptsReturn': returnStatus != 'FULL',
  'issuedAs': null,
};

Map<String, dynamic> payment({
  String available = '150.00',
  List<Object> allocations = const [],
}) => {
  'id': paymentId,
  'number': 8,
  'kind': 'CUSTOMER_PAYMENT',
  'state': 'POSTED',
  'date': '2026-12-26T00:00:00.000Z',
  'partyName': 'Fictional Traders',
  'customerId': customerId,
  'subtotal': '0',
  'discount': '0',
  'charges': '0',
  'amount': '150',
  'available': available,
  'reversible': true,
  'allocations': allocations,
  'issuedAs': {
    'business': {'name': 'Old Name', 'address': '1 Old Road'},
    'party': {'name': 'Fictional Traders', 'city': 'Lahore'},
  },
};

Map<String, dynamic> openItems(List<Object?> rows) => {
  ...pageOf(rows),
  'name': 'Fictional Traders',
  'owed': '130.00',
  'unallocated': '150.00',
  'balance': '-20.00',
};
Map<String, dynamic> open(String id, int number, String remaining) => {
  'id': id,
  'number': number,
  'kind': 'INVOICE',
  'date': '2026-12-20',
  'amount': '100',
  'remaining': remaining,
};

Reply reply(Seen request) => switch ((request.method, request.path)) {
  (_, '/auth/me') => Reply(200, identity()),
  (_, '/access/me') => const Reply(200, allPermissions),
  (_, '/erp/registers/accounts') => Reply(200, pageOf([account])),
  ('GET', '/erp/transactions/$paymentId') => Reply(200, {'data': payment()}),
  ('GET', '/sales/invoices/$invoiceId') => Reply(200, {'data': invoice()}),
  ('GET', '/erp/open-items/customers/$customerId') => Reply(
    200,
    openItems([open(invoiceId, 5, '100.00'), open(otherId, 6, '30.00')]),
  ),
  ('POST', '/sales/invoices/$invoiceId/return-quote') => const Reply(200, {
    'data': {
      'subtotal': '50.00',
      'discount': '0.00',
      'charges': '0.00',
      'amount': '50.00',
      'appliedToBalance': '10.00',
      'excess': '40.00',
      'lines': <Object>[],
    },
  }),
  ('POST', _) => const Reply(201, {
    'data': {'id': 'done'},
  }),
  _ => Reply.error(404, 'NOT_FOUND'),
};

Future<FakeServer> show(
  WidgetTester tester,
  Widget screen, [
  Reply Function(Seen)? handler,
]) async {
  final server = FakeServer(handler ?? reply);
  tester.view.physicalSize = const Size(400, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    ProviderScope(
      retry: (_, _) => null,
      overrides: [
        transportProvider.overrideWithValue(server),
        sessionStoreProvider.overrideWithValue(MemorySessionStore(signedIn())),
        submissionStoreProvider.overrideWithValue(MemorySubmissionStore()),
      ],
      child: MaterialApp(home: screen),
    ),
  );
  await tester.pumpAndSettle();
  return server;
}

void main() {
  testWidgets('a payment is split over the documents the user chooses', (
    tester,
  ) async {
    final server = await show(
      tester,
      const TransactionDetailScreen(id: paymentId),
    );
    expect(find.text('PKR 150.00'), findsNWidgets(2)); // amount, unallocated
    await tester.tap(find.text('Allocate to documents'));
    await tester.pumpAndSettle();
    final first = find.byKey(const ValueKey('allocate-$invoiceId'));
    final second = find.byKey(const ValueKey('allocate-$otherId'));
    // Nothing is chosen for the user.
    expect(tester.widget<TextField>(first).controller!.text, '');

    await tester.enterText(first, '100');
    await tester.enterText(second, '30.01');
    await tester.pump();
    expect(find.text('Too much'), findsOneWidget);
    await tester.tap(find.text('Allocate'));
    await tester.pumpAndSettle();
    expect(server.posts('/erp/allocations'), isEmpty);

    await tester.enterText(second, '20.5');
    await tester.pump();
    expect(find.text('PKR 29.50 will stay unallocated'), findsOneWidget);
    await tester.tap(find.text('Allocate'));
    await tester.pumpAndSettle();
    final body = server.posts('/erp/allocations').single.body!;
    expect(body.remove('requestId'), isA<String>());
    expect(body, {
      'sourceId': paymentId,
      'items': [
        {'invoiceId': invoiceId, 'amount': '100.00'},
        {'invoiceId': otherId, 'amount': '20.50'},
      ],
    });
  });

  testWidgets('amounts adding up to more than the payment are refused', (
    tester,
  ) async {
    final server = await show(
      tester,
      const TransactionDetailScreen(id: paymentId),
      (request) => request.path == '/erp/transactions/$paymentId'
          ? Reply(200, {'data': payment(available: '110.00')})
          : reply(request),
    );
    await tester.tap(find.text('Allocate to documents'));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('allocate-$invoiceId')),
      '100',
    );
    await tester.enterText(
      find.byKey(const ValueKey('allocate-$otherId')),
      '30',
    );
    await tester.pump();
    expect(find.text('PKR 20.00 more than is unallocated'), findsOneWidget);
    await tester.tap(find.text('Allocate'));
    await tester.pumpAndSettle();
    expect(server.posts('/erp/allocations'), isEmpty);
  });

  testWidgets('an allocation is removed with a reason', (tester) async {
    final server = await show(
      tester,
      const TransactionDetailScreen(id: paymentId),
      (request) => request.path == '/erp/transactions/$paymentId'
          ? Reply(200, {
              'data': payment(
                available: '0.00',
                allocations: [
                  {
                    'id': 'a1',
                    'amount': '150',
                    'date': '2026-12-26T00:00:00.000Z',
                    'releasedOn': null,
                    'source': {
                      'id': paymentId,
                      'number': 8,
                      'kind': 'CUSTOMER_PAYMENT',
                    },
                    'target': {'id': invoiceId, 'number': 5, 'kind': 'INVOICE'},
                  },
                ],
              ),
            })
          : reply(request),
    );
    expect(find.text('Allocate to documents'), findsNothing);
    await tester.tap(find.byTooltip('Remove allocation'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Wrong invoice');
    await tester.pump();
    await tester.tap(find.text('Remove'));
    await tester.pumpAndSettle();
    expect(
      server.posts('/erp/allocations/a1/release').single.body!['notes'],
      'Wrong invoice',
    );
  });

  testWidgets('a return is priced by the server and sent with its damage', (
    tester,
  ) async {
    final server = await show(tester, const InvoiceDetailScreen(id: invoiceId));
    await tester.tap(find.text('Return goods'));
    await tester.pumpAndSettle();
    expect(find.textContaining('3 can be returned'), findsOneWidget);
    final count = find.byKey(const ValueKey('return-$lineId'));

    await tester.enterText(count, '4');
    await tester.pumpAndSettle();
    expect(find.text('Too many'), findsOneWidget);
    expect(server.posts('/sales/invoices/$invoiceId/return-quote'), isEmpty);

    await tester.enterText(count, '2');
    await tester.enterText(find.byKey(const ValueKey('damaged-$lineId')), '1');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(find.text('Customer credit, or refunded'), findsOneWidget);
    expect(find.text('40.00'), findsOneWidget);

    await tester.enterText(find.byKey(const ValueKey('refund')), '15');
    await tester.pumpAndSettle();
    await tester.tap(
      find.textContaining('Refunded from account'),
      warnIfMissed: false,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Counter cash').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('reason')), 'Leaking');
    await tester.pump();
    await tester.tap(find.text('Post return'));
    await tester.pumpAndSettle();
    final body = server
        .posts('/sales/invoices/$invoiceId/returns')
        .single
        .body!;
    expect(body['refund'], '15.00');
    expect(body['accountId'], account['id']);
    expect(body['notes'], 'Leaking');
    expect(body['lines'], [
      {'lineId': lineId, 'quantity': 2, 'damagedQuantity': 1},
    ]);
  });

  testWidgets(
    'a document says what it was issued with, or that it is unknown',
    (tester) async {
      await show(tester, const InvoiceDetailScreen(id: invoiceId));
      await tester.tap(find.text('Details at time of issue'));
      await tester.pumpAndSettle();
      expect(
        find.text('These were not recorded for this document.'),
        findsOneWidget,
      );
      await tester.pumpWidget(const SizedBox());
      await show(tester, const TransactionDetailScreen(id: paymentId));
      await tester.tap(find.text('Details at time of issue'));
      await tester.pumpAndSettle();
      expect(find.text('Old Name\n1 Old Road'), findsOneWidget);
    },
  );

  testWidgets('an opening can be recorded either way from the ledger', (
    tester,
  ) async {
    final server = await show(
      tester,
      const LedgerScreen(scope: LedgerScope.customers, id: customerId),
      (request) => request.path == '/erp/ledgers/customers/$customerId'
          ? Reply(200, {
              ...pageOf([]),
              'name': 'Fictional Traders',
              'opening': '0',
              'balance': '-20.00',
            })
          : reply(request),
    );
    expect(find.text('Unallocated customer credit'), findsOneWidget);
    expect(find.text('150.00'), findsOneWidget);
    await tester.tap(find.byTooltip('Opening balance'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Opening: we held their credit'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField).first, '80');
    await tester.pump();
    await tester.tap(find.text('Post opening customer credit'));
    await tester.pumpAndSettle();
    final body = server.posts('/erp/transactions').single.body!;
    expect(
      [body['kind'], body['customerId'], body['amount']],
      ['CUSTOMER_OPENING_CREDIT', customerId, '80'],
    );
  });

  test('credits count towards what is outstanding, and read as settled', () {
    final part = Invoice.fromJson(invoice(received: '30', credited: '50'));
    expect(part.outstanding, Decimal.fromInt(20));
    expect(part.statusLabel, 'Partially paid');
    expect(
      Invoice.fromJson(invoice(received: '30', credited: '70')).statusLabel,
      'Settled',
    );
    expect(Invoice.fromJson(invoice()).statusLabel, 'Paid');
    expect(
      Invoice.fromJson(invoice(returnStatus: 'FULL')).statusLabel,
      'Returned',
    );
  });

  test('a goods return in a ledger opens the return, not an invoice', () {
    LedgerEntry entry(String kind) => LedgerEntry.fromJson({
      'id': 'x',
      'kind': kind,
      'date': '2026-12-26',
      'amount': '-5',
      'balance': '0',
    });
    expect(entry('SALE_RETURN').sourceRoute, '/transactions/detail/x');
    expect(entry('INVOICE').sourceRoute, '/invoices/x');
    expect(TxKind.fromWire('FROM_THE_FUTURE'), TxKind.unknown);
    expect(TxKind.unknown.singular, isNot(contains('Expense')));
    for (final kind in TxKind.known) {
      expect(TxKind.fromWire(kind.wire), kind);
    }
  });

  testWidgets('damage without a cost is completed, not reversed', (
    tester,
  ) async {
    final server = await show(
      tester,
      const TransactionDetailScreen(id: 'damage'),
      (request) => request.path == '/erp/transactions/damage'
          ? const Reply(200, {
              'data': {
                'id': 'damage',
                'number': 3,
                'kind': 'DAMAGE',
                'state': 'POSTED',
                'date': '2026-06-01T00:00:00.000Z',
                'subtotal': '0',
                'discount': '0',
                'charges': '0',
                'amount': '0',
                'reversible': true,
                'lines': [
                  {
                    'id': 'l',
                    'productId': 'p',
                    'productName': 'Can',
                    'quantity': -2,
                    'rate': '0',
                    'total': '0',
                    'unitCost': null,
                    'costCorrections': <Object>[],
                  },
                ],
              },
            })
          : reply(request),
    );
    expect(find.textContaining('Unit cost unknown'), findsOneWidget);
    await tester.tap(find.text('Supply missing cost'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, '12.5');
    await tester.enterText(find.byType(TextField).last, 'June bill');
    await tester.pump();
    await tester.tap(find.text('Save cost'));
    await tester.pumpAndSettle();
    final sent = server.posts('/erp/transactions/damage/cost-corrections');
    expect(sent.single.body!['unitCost'], '12.50');
    expect(sent.single.body!['notes'], 'June bill');
  });

  testWidgets('the profit statement adds up', (tester) async {
    // 113.75 net sales - 70 cost = 43.75; less 30 lost and 10 spent = 3.75.
    final summary = DashboardSummary.fromJson({
      'asOf': '2026-12-27',
      'financial': {
        'sales': '113.75',
        'returns': '81.24',
        'discounts': '5.83',
        'purchases': '0',
        'expenses': '10',
        'cogs': '70',
        'gross': '43.75',
        'net': '3.75',
        'inventoryLoss': '30',
        'inventoryLossKnown': '30',
        'uncostedLosses': 0,
      },
      'positions': {
        for (final key in [
          'receivable',
          'payable',
          'customerCredits',
          'supplierAdvances',
          'cash',
          'bank',
        ])
          key: '0',
        'invoiceCount': 0,
        'billCount': 0,
      },
      'stock': {'quantity': '0', 'tracked': 0, 'low': 0, 'valuation': '0'},
    });
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          profitLossProvider.overrideWith((ref) async => summary),
          submissionStoreProvider.overrideWithValue(MemorySubmissionStore()),
          sessionStoreProvider.overrideWithValue(MemorySessionStore()),
        ],
        child: const MaterialApp(home: ProfitLossScreen()),
      ),
    );
    await tester.pumpAndSettle();
    final figures = [
      for (final text in tester.widgetList<Text>(
        // The statement is the first card; the charts follow it.
        find.descendant(
          of: find.byType(Card).first,
          matching: find.byType(Text),
        ),
      ))
        text.data!,
    ];
    expect(figures, [
      'Net sales',
      '113.75',
      'Estimated cost of goods sold',
      '(70.00)',
      'Estimated gross profit',
      '43.75',
      'Estimated inventory loss',
      '(30.00)',
      'Operating expenses',
      '(10.00)',
      'Estimated net profit',
      '3.75',
    ]);
  });
}
