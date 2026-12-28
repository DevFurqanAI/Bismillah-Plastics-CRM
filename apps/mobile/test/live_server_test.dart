import 'dart:io';

import 'package:decimal/decimal.dart';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/api/submission.dart';
import 'package:mobile/src/auth/auth_controller.dart';
import 'package:mobile/src/common/business_date.dart';
import 'package:mobile/src/common/money.dart';
import 'package:mobile/src/common/paged_query.dart';
import 'package:mobile/src/dashboard/dashboard_repository.dart';
import 'package:mobile/src/masters/master_models.dart';
import 'package:mobile/src/masters/master_repository.dart';
import 'package:mobile/src/materials/material_models.dart';
import 'package:mobile/src/materials/material_repository.dart';
import 'package:mobile/src/registers/register_models.dart';
import 'package:mobile/src/registers/register_repository.dart';
import 'package:mobile/src/sales/sales_models.dart';
import 'package:mobile/src/sales/sales_repository.dart';
import 'package:mobile/src/transactions/settlement.dart';
import 'package:mobile/src/transactions/transaction_models.dart';
import 'package:mobile/src/transactions/transaction_repository.dart';

import 'support/fake_server.dart';

/// The phone's half of apps/api/test/mobile-client-database.test.mjs, which
/// starts a server on a throwaway database, plays the browser's half and runs
/// this file once per [_phase]. Skipped in an ordinary `flutter test`.
///
/// Every expected figure is worked out in that file from the entries made.
final _phase = Platform.environment['LIVE_PHASE'];

void main() {
  late ProviderContainer app;
  final today = BusinessDate.today();

  setUp(() async {
    if (_phase == null) return;
    app = ProviderContainer(
      retry: (_, _) => null,
      overrides: [
        sessionStoreProvider.overrideWithValue(
          MemorySessionStore(signedIn(Platform.environment['LIVE_TOKEN']!)),
        ),
        submissionStoreProvider.overrideWithValue(MemorySubmissionStore()),
      ],
    );
    app.listen(authControllerProvider, (_, _) {});
    app.listen(submissionsProvider, (_, _) {});
    for (
      var i = 0;
      i < 100 && app.read(authControllerProvider) is! AuthSignedIn;
      i++
    ) {
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
    expect(app.read(authControllerProvider), isA<AuthSignedIn>());
  });
  tearDown(() {
    if (_phase != null) app.dispose();
  });

  Future<Map<String, dynamic>> post(
    String path,
    Map<String, dynamic> body,
  ) async {
    final outcome = await app
        .read(submissionsProvider.notifier)
        .send(path: path, body: body, label: 'Live');
    if (outcome is SubmissionRejected) fail('$path: ${outcome.failure}');
    return (outcome as SubmissionSaved).data;
  }

  Future<MasterRecord> find(MasterKind kind, String name) async =>
      (await app
              .read(masterRepositoryProvider)
              .list(kind, ListQuery(search: name), 1))
          .data
          .singleWhere((r) => r.name == name);
  Future<PaymentAccount> account(String name) async =>
      (await app
              .read(registerRepositoryProvider)
              .list(RegisterKind.accounts, const ListQuery(), 1))
          .data
          .cast<PaymentAccount>()
          .singleWhere((r) => r.name == name);
  Future<int> stock(String product) async =>
      (await app.read(salesRepositoryProvider).stock(const ListQuery(), 1)).data
          .singleWhere((r) => r.id == product)
          .quantity;
  Future<StockMaterial> material(String name) async =>
      (await app
              .read(materialRepositoryProvider)
              .list(const ListQuery(status: 'all'), 1))
          .data
          .singleWhere((r) => r.name == name);
  Future<String> balance(LedgerScope scope, String id) async => Money.toRequest(
    (await app.read(salesRepositoryProvider).ledger(scope, id)).balance,
  );

  test('phase 1: sell from the phone what the browser set up', () async {
    final product = await find(MasterKind.products, 'Shared can');
    final customer = parseMaster(
      MasterKind.customers,
      await post('/customers', {'name': 'Shared customer', 'notes': ''}),
    );
    final row = await post('/sales/invoices', {
      'customerId': customer.id,
      'date': today,
      'lines': [
        {'productId': product.id, 'quantity': 12, 'rate': '100.00'},
      ],
      'discount': '50.00',
      'charges': '0.00',
      'received': '0.00',
      'notes': '',
      'draft': false,
    });
    final invoice = Invoice.fromJson(row);
    expect(Money.toRequest(invoice.total), '1150.00');
    expect(invoice.acceptsPayment, isTrue);
  }, skip: _phase == '1' ? false : 'Run by the API suite.');

  test('phase 2: see the browser’s payment, then undo the sale', () async {
    final sales = app.read(salesRepositoryProvider);
    final product = await find(MasterKind.products, 'Shared can');
    final customer = await find(MasterKind.customers, 'Shared customer');
    final cash = await account('Shared cash');
    final listed = (await sales.invoices(
      const ListQuery(search: 'Shared customer', sort: 'date'),
      1,
      status: 'OPEN',
    )).data.single;
    final invoice = await sales.invoice(listed.id);
    expect(Money.toRequest(invoice.outstanding), '750.00');
    expect(await stock(product.id), 38);
    expect(await balance(LedgerScope.customers, customer.id), '750.00');
    expect(await balance(LedgerScope.accounts, cash.id), '1400.00');
    final summary = await app
        .read(dashboardRepositoryProvider)
        .summary(DateRange(today, today));
    expect(Money.toRequest(summary.financial.sales), '1150.00');
    expect(Money.toRequest(summary.financial.gross!), '430.00');
    expect(Money.toRequest(summary.positions.receivable), '750.00');
    expect(summary.asOf, today);

    final undo = {'date': today, 'notes': 'Entered by mistake'};
    await post('/sales/receipts/${invoice.receipts.single.id}/reverse', undo);
    await post('/sales/invoices/${invoice.id}/cancel', undo);
    final after = await sales.invoice(invoice.id);
    expect(after.isReversed, isTrue);
    expect(after.outstanding, Money.parse('0'));
    expect(after.acceptsPayment, isFalse);
    expect(await balance(LedgerScope.customers, customer.id), '0.00');
  }, skip: _phase == '2' ? false : 'Run by the API suite.');

  test('phase 3: the other everyday entries', () async {
    final product = await find(MasterKind.products, 'Shared can');
    final cash = await account('Shared cash');
    final bank = await account('Shared bank');
    final supplier = parseMaster(
      MasterKind.suppliers,
      await post('/suppliers', {'name': 'Shared supplier', 'notes': ''}),
    );
    final categories = await app
        .read(registerRepositoryProvider)
        .list(RegisterKind.expenseCategories, const ListQuery(), 1);
    Future<Transaction> record(Map<String, dynamic> body) async =>
        Transaction.fromJson(
          await post('/erp/transactions', {
            'date': today,
            'reference': '',
            'notes': 'Live',
            ...body,
          }),
        );
    final bill = await record({
      'kind': 'PURCHASE',
      'supplierId': supplier.id,
      'lines': [
        {
          'materialId': (await material('Shared dana')).id,
          'quantity': '10',
          'rate': '60.00',
        },
      ],
      'discount': '0.00',
      'charges': '0.00',
      'paid': '0.00',
      'draft': false,
    });
    expect(bill.isOpenBill, isTrue);
    expect(bill.lines, isEmpty);
    expect(bill.supplies.single.size, '10 kg');
    await record({
      'kind': 'SUPPLIER_PAYMENT',
      'supplierId': supplier.id,
      'billId': bill.id,
      'amount': '200.00',
      'accountId': cash.id,
    });
    await record({
      'kind': 'PRODUCTION',
      'productId': product.id,
      'quantity': 5,
      'materials': [
        {
          'materialId': (await material('Shared dana')).id,
          'quantity': '2.5',
          'basis': 'ESTIMATED',
        },
      ],
    });
    // Scrap into our own dana, then green cans from both recycled sources.
    final scrap = await material('Shared scrap');
    final own = await material('Shared own'), market = await material('Market');
    final recycled = await record({
      'kind': 'RECYCLING',
      'scrapId': scrap.id,
      'scrapQuantity': '20',
      'danaId': own.id,
      'danaQuantity': '18.125',
    });
    expect(recycled.stockMoved, '-20 kg → 18.125 kg');
    final green = await find(MasterKind.products, 'Green can');
    expect((green as Product).variant, ProductVariant.recycled);
    final mixed = {
      'kind': 'PRODUCTION',
      'productId': green.id,
      'quantity': 4,
      'materials': [
        {'materialId': market.id, 'quantity': '3', 'basis': 'MEASURED'},
        {'materialId': own.id, 'quantity': '2.25', 'basis': 'ESTIMATED'},
      ],
    };
    final made = await record(mixed);
    expect(made.used, 'Market 3 kg, Shared own 2.25 kg');
    expect(made.supplies.first.basis, Basis.measured);
    await expectLater(
      record({
        ...mixed,
        'materials': [
          {
            'materialId': (await material('Shared dana')).id,
            'quantity': '1',
            'basis': 'ESTIMATED',
          },
        ],
      }),
      throwsA(anything),
    );
    expect(await stock(green.id), 4);
    for (final (name, left) in [
      ('Shared dana', '7.5'),
      ('Shared scrap', '10'),
      ('Shared own', '15.875'),
      ('Market', '7'),
    ]) {
      expect((await material(name)).quantity, Decimal.parse(left));
    }
    await record({
      'kind': 'ADJUSTMENT',
      'productId': product.id,
      'quantity': -3,
    });
    await record({
      'kind': 'EXPENSE',
      'categoryId': categories.data.single.id,
      'amount': '100.00',
      'accountId': cash.id,
    });
    await record({
      'kind': 'TRANSFER',
      'amount': '300.00',
      'accountId': cash.id,
      'destinationId': bank.id,
    });
    expect(await stock(product.id), 52);
    expect(await balance(LedgerScope.accounts, cash.id), '400.00');
    expect(await balance(LedgerScope.accounts, bank.id), '300.00');
    expect(await balance(LedgerScope.suppliers, supplier.id), '400.00');
    final open = await app
        .read(transactionRepositoryProvider)
        .openBills(supplier.id, '', 1);
    expect(Money.toRequest(open.data.single.outstanding!), '400.00');
  }, skip: _phase == '3' ? false : 'Run by the API suite.');

  test('phase 4: allocate, take goods back and send goods back', () async {
    final sales = app.read(salesRepositoryProvider);
    final settlement = app.read(settlementRepositoryProvider);
    final transactions = app.read(transactionRepositoryProvider);
    final customer = await find(MasterKind.customers, 'Shared customer');
    final supplier = await find(MasterKind.suppliers, 'Shared supplier');
    final product = await find(MasterKind.products, 'Shared can');
    final cash = await account('Shared cash');
    Future<(List<OpenItem>, OpenTotals)> open(OpenSide side) async {
      final (page, totals) = await settlement.openItems((
        scope: LedgerScope.customers,
        id: customer.id,
        side: side,
      ), 1);
      return (page.data, totals);
    }

    final (documents, before) = await open(OpenSide.documents);
    final (credits, _) = await open(OpenSide.credits);
    expect(Money.toRequest(before.owed), '1000.00');
    expect(Money.toRequest(before.unallocated), '1300.00');
    final paid = Transaction.fromJson(
      await post('/erp/allocations', {
        'sourceId': credits.single.record.id,
        'items': [
          {'invoiceId': documents.single.record.id, 'amount': '1000.00'},
        ],
      }),
    );
    expect(Money.toRequest(paid.available!), '300.00');

    final invoice = await sales.invoice(documents.single.record.id);
    expect(invoice.statusLabel, 'Settled');
    final path = '/sales/invoices/${invoice.id}';
    final quote = await settlement.quote(path, {invoice.lines.single.id: 4});
    expect(Money.toRequest(quote.excess), '400.00');
    final back = Transaction.fromJson(
      await post('$path/returns', {
        'date': today,
        'notes': 'Leaking',
        'refund': '150.00',
        'accountId': cash.id,
        'lines': [
          {
            'lineId': invoice.lines.single.id,
            'quantity': 4,
            'damagedQuantity': 1,
          },
        ],
      }),
    );
    expect(Money.toRequest(back.available!), '250.00');
    expect(back.issuedAs, isNotNull);

    final bill = (await transactions.list(
      TxKind.purchase,
      const ListQuery(sort: 'date'),
      1,
    )).data.single;
    final sent = Transaction.fromJson(
      await post('/erp/transactions/${bill.id}/returns', {
        'date': today,
        'notes': 'Poor batch',
        'refund': '0.00',
        'lines': [
          {'lineId': bill.supplies.single.id, 'quantity': '7'},
        ],
      }),
    );
    expect(Money.toRequest(sent.available!), '20.00');
    expect((await transactions.get(bill.id)).statusLabel, 'Settled');
    expect(await stock(product.id), 45);
    expect((await material('Shared dana')).quantity, Decimal.parse('0.5'));
    expect(await balance(LedgerScope.accounts, cash.id), '1550.00');
    expect(await balance(LedgerScope.customers, customer.id), '-550.00');
    expect(await balance(LedgerScope.suppliers, supplier.id), '-20.00');
    final financial =
        (await app
                .read(dashboardRepositoryProvider)
                .summary(DateRange(today, today)))
            .financial;
    expect(Money.toRequest(financial.inventoryLoss!), '60.00');
    expect(Money.toRequest(financial.net!), '80.00');
  }, skip: _phase == '4' ? false : 'Run by the API suite.');

  // The last step of the factory month in apps/api/test/acceptance.mjs.
  test('phase 5: finish the month and read its closing figures', () async {
    final settlement = app.read(settlementRepositoryProvider);
    final ravi = await find(MasterKind.customers, 'Ravi Traders');
    final cash = await account('Factory cash');
    final bank = await account('Meezan current account');
    Future<List<OpenItem>> open(OpenSide side) async =>
        (await settlement.openItems((
          scope: LedgerScope.customers,
          id: ravi.id,
          side: side,
        ), 1)).$1.data;
    final payment = (await open(OpenSide.credits)).single;
    final opening = (await open(OpenSide.documents)).single;
    await post('/erp/allocations', {
      'sourceId': payment.record.id,
      'items': [
        {'documentId': opening.record.id, 'amount': '45000.00'},
      ],
    });
    await post('/erp/transactions', {
      'kind': 'CUSTOMER_REFUND',
      'sourceId': payment.record.id,
      'date': today,
      'amount': '5000.00',
      'accountId': cash.id,
      'reference': '',
      'notes': '',
    });
    final categories = await app
        .read(registerRepositoryProvider)
        .list(RegisterKind.expenseCategories, const ListQuery(), 1);
    for (final (name, amount, from) in [
      ('Electricity', '18000.00', cash),
      ('Transport', '4500.00', bank),
    ]) {
      await post('/erp/transactions', {
        'kind': 'EXPENSE',
        'date': today,
        'amount': amount,
        'accountId': from.id,
        'categoryId': categories.data.firstWhere((c) => c.name == name).id,
        'reference': '',
        'notes': name,
      });
    }

    final summary = await app
        .read(dashboardRepositoryProvider)
        .summary(DateRange('2020-01-01', today));
    final f = summary.financial;
    expect(
      [
        f.sales,
        f.cogs!,
        f.gross!,
        f.inventoryLoss!,
        f.expenses,
        f.net!,
      ].map(Money.toRequest),
      ['93640.00', '58000.00', '35640.00', '3600.00', '22500.00', '9540.00'],
    );
    expect(await balance(LedgerScope.customers, ravi.id), '-10000.00');
    expect(await balance(LedgerScope.accounts, cash.id), '170800.00');
    expect(await balance(LedgerScope.accounts, bank.id), '345500.00');
    for (final (kind, scope, name, closing) in [
      (
        MasterKind.customers,
        LedgerScope.customers,
        'Chenab Stores',
        '26640.00',
      ),
      (
        MasterKind.suppliers,
        LedgerScope.suppliers,
        'Lahore Polymers',
        '71600.00',
      ),
      (
        MasterKind.suppliers,
        LedgerScope.suppliers,
        'Faisal Packaging',
        '-15000.00',
      ),
    ]) {
      expect(await balance(scope, (await find(kind, name)).id), closing);
    }
    for (final (name, units) in [
      ('Water can 19L', 161),
      ('Laundry basket', 120),
    ]) {
      expect(await stock((await find(MasterKind.products, name)).id), units);
    }
    expect((await material('HDPE granules')).quantity, Decimal.fromInt(300));
  }, skip: _phase == '5' ? false : 'Run by the API suite.');

  // The other half is apps/api/test/request-safety-database.test.mjs. Its link
  // records a `lost` request but drops the answer, and keeps a `late` one back.
  test('phase 6: lost answers and late arrivals', () async {
    final submissions = app.read(submissionsProvider.notifier);
    Future<PendingSubmission> lose(
      String path,
      Map<String, dynamic> body,
    ) async {
      final outcome = await submissions.send(
        path: path,
        body: body,
        label: 'Live',
      );
      return (outcome as SubmissionUnresolved).pending;
    }

    for (final path in ['/customers', '/suppliers', '/products']) {
      final pending = await lose(path, {'name': 'Once', 'notes': 'lost'});
      expect(await submissions.retry(pending), isA<SubmissionSaved>());
    }
    final cash = await account('Shared cash');
    Map<String, dynamic> put(String amount, String notes) => {
      'kind': 'CONTRIBUTION',
      'date': today,
      'reference': '',
      'accountId': cash.id,
      'amount': amount,
      'notes': notes,
    };
    final recorded = await lose('/erp/transactions', put('30.00', 'lost'));
    expect(await submissions.discard(recorded), isFalse);
    final late = await lose('/erp/transactions', put('50.00', 'late'));
    expect(await submissions.discard(late), isTrue);
    await post('/erp/transactions', put('50.00', 'again'));
    expect(app.read(submissionsProvider), isEmpty);
  }, skip: _phase == '6' ? false : 'Run by the API suite.');
}
