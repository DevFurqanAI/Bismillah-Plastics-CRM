import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/api/api_exception.dart';
import 'package:mobile/src/api/submission.dart';
import 'package:mobile/src/auth/auth_controller.dart';
import 'package:mobile/src/common/widgets/record_picker.dart';
import 'package:mobile/src/masters/master_models.dart';
import 'package:mobile/src/materials/material_models.dart';
import 'package:mobile/src/materials/material_widgets.dart';
import 'package:mobile/src/transactions/screens/transaction_form_screen.dart';
import 'package:mobile/src/transactions/transaction_models.dart';

import 'support/fake_server.dart';

/// Materials, and the forms that move them. The server's own tests cover the
/// stock; these cover what the phone offers, shows and sends.
void main() {
  Map<String, dynamic> product(String id, String name, String? variant) => {
    'id': id,
    'name': name,
    'size': '5L',
    'variant': variant,
    'notes': '',
    'isActive': true,
    'revision': 1,
    'sellingPrice': '10',
    'costPrice': null,
    'lowStockThreshold': null,
  };

  group('quantities', () {
    test('keep three decimals exactly, and their unit', () {
      expect(measure(Decimal.parse('0.125'), MaterialUnit.kg), '0.125 kg');
      expect(measure(Decimal.parse('12.500'), MaterialUnit.litre), '12.5 L');
      expect(measure(null, MaterialUnit.bag), '—');
      expect(
        valueOf(Decimal.parse('0.333'), Decimal.parse('10.55')),
        Decimal.parse('3.51'),
      );
    });

    test('a unit or class this version does not know is not guessed at', () {
      expect(
        () => MaterialUnit.fromWire('TONNE'),
        throwsA(isA<ApiException>()),
      );
      expect(() => MaterialClass.fromWire('X'), throwsA(isA<ApiException>()));
    });

    test('dana made here cannot be put on a bill', () {
      expect(MaterialClass.bought, isNot(contains(MaterialClass.ownRecycled)));
      expect(MaterialClass.bought, contains(MaterialClass.boughtRecycled));
    });
  });

  test('a chosen product says which dana it is made from, once', () {
    String label(String name, String? variant) =>
        Product.fromJson(product('p', name, variant)).label;
    expect(label('Can', 'PURE'), 'Can (Pure)');
    expect(label('Recycled can', 'RECYCLED'), 'Recycled can');
    expect(label('Can', null), 'Can');
  });

  test('a bill needs whole lines, and each material once', () {
    SupplyDraft line(String id, String quantity, String rate) => SupplyDraft()
      ..record = PickedRecord(id, id)
      ..quantity.text = quantity
      ..rate.text = rate;
    expect(supplyProblem([]), isNotNull);
    expect(supplyProblem([line('a', '0.5', '10')]), isNull);
    expect(supplyProblem([line('a', '0', '10')]), contains('quantity'));
    expect(supplyProblem([line('a', '0.001', '1')]), contains('one paisa'));
    expect(
      supplyProblem([line('a', '1', '1'), line('a', '1', '1')]),
      contains('only once'),
    );
    final service = SupplyDraft(service: true)
      ..record = const PickedRecord('c', 'Transport')
      ..rate.text = '500';
    expect(supplyProblem([service]), contains('description'));
    service.description.text = 'Truck';
    expect(supplyProblem([service]), isNull);
    expect(service.toJson(), {
      'categoryId': 'c',
      'description': 'Truck',
      'amount': '500',
    });
  });

  Map<String, dynamic> material(String id, String kind) => {
    'id': id,
    'name': 'Stock $id',
    'classification': kind,
    'unit': 'KG',
    'notes': '',
    'quantity': '50.5',
    'lowStockThreshold': null,
    'isActive': true,
    'revision': 1,
  };
  final stock = [
    material('pure', 'PURE_DANA'),
    material('market', 'RECYCLED_DANA_PURCHASED'),
    material('own', 'RECYCLED_DANA_INTERNAL'),
    material('blue', 'COLOUR'),
    material('scrap', 'SCRAP'),
  ];

  Future<FakeServer> open(WidgetTester tester, TxKind kind) async {
    tester.view.physicalSize = const Size(400, 2200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final server = FakeServer(
      (request) => switch ((request.method, request.path)) {
        (_, '/auth/me') => Reply(200, identity()),
        (_, '/access/me') => const Reply(200, allPermissions),
        ('GET', '/products') => Reply(
          200,
          pageOf([
            product('p1', 'Clear can', 'PURE'),
            product('p2', 'Green can', 'RECYCLED'),
            product('p3', 'Old can', null),
          ]),
        ),
        ('GET', '/materials') => Reply(
          200,
          pageOf([
            for (final row in stock)
              if ([
                null,
                row['classification'],
              ].contains(request.query['classification']))
                row,
          ]),
        ),
        ('GET', _) => Reply(200, pageOf(const [])),
        _ => Reply.error(409, 'INSUFFICIENT_STOCK', 'Not enough in stock.'),
      },
    );
    await tester.pumpWidget(
      ProviderScope(
        retry: (_, _) => null,
        overrides: [
          transportProvider.overrideWithValue(server),
          sessionStoreProvider.overrideWithValue(
            MemorySessionStore(signedIn()),
          ),
          submissionStoreProvider.overrideWithValue(MemorySubmissionStore()),
        ],
        child: MaterialApp(home: TransactionFormScreen(kind: kind)),
      ),
    );
    await tester.pumpAndSettle();
    return server;
  }

  Finder labelled(String text) => find.byWidgetPredicate(
    (w) =>
        w is InputDecorator && (w.decoration.labelText ?? '').startsWith(text),
  );
  Future<void> pick(WidgetTester tester, String label, String choice) async {
    await tester.tap(labelled(label).first);
    await tester.pumpAndSettle();
    await tester.tap(
      find
          .ancestor(
            of: find.textContaining(choice),
            matching: find.byType(ListTile),
          )
          .last,
    );
    await tester.pumpAndSettle();
  }

  Future<void> type(WidgetTester tester, Finder field, String text) async {
    await tester.enterText(field, text);
    await tester.pumpAndSettle();
  }

  Finder amount(MaterialClass kind) => find.descendant(
    of: find.byKey(ValueKey('quantity-${kind.wire}')),
    matching: find.byType(TextField),
  );
  final cans = find.byWidgetPredicate(
    (w) =>
        w is TextField &&
        (w.decoration?.labelText ?? '').startsWith('Number of cans'),
  );

  testWidgets('a recycled can takes bought and own dana, each on its own', (
    tester,
  ) async {
    final server = await open(tester, TxKind.production);
    expect(labelled('Pure dana'), findsNothing, reason: 'no product yet');
    await pick(tester, 'Product', 'Green can');
    expect(find.text('Green can (Recycled) · 5L'), findsOne);
    expect(labelled('Pure dana'), findsNothing);
    await type(tester, cans, '40');
    await pick(tester, 'Recycled dana, bought', 'Stock market');
    await type(tester, amount(MaterialClass.boughtRecycled), '12.125');
    await pick(tester, 'Recycled dana, made here', 'Stock own');
    await type(tester, amount(MaterialClass.ownRecycled), '7.5');
    await tester.tap(find.text('Post production'));
    await tester.pumpAndSettle();
    final body = server.posts('/erp/transactions').single.body!;
    expect(body['productId'], 'p2');
    expect(body['quantity'], 40);
    expect(body['materials'], [
      {'materialId': 'market', 'quantity': '12.125', 'basis': 'ESTIMATED'},
      {'materialId': 'own', 'quantity': '7.5', 'basis': 'ESTIMATED'},
    ]);
  });

  testWidgets('changing to a pure can forgets the recycled dana chosen', (
    tester,
  ) async {
    final server = await open(tester, TxKind.production);
    await pick(tester, 'Product', 'Green can');
    await type(tester, cans, '4');
    await pick(tester, 'Recycled dana, made here', 'Stock own');
    await type(tester, amount(MaterialClass.ownRecycled), '7.5');
    await pick(tester, 'Product', 'Clear can');
    expect(labelled('Recycled dana'), findsNothing);
    await tester.tap(find.text('Post production'));
    await tester.pumpAndSettle();
    expect(server.posts('/erp/transactions'), isEmpty, reason: 'no dana yet');
    await pick(tester, 'Pure dana', 'Stock pure');
    await type(tester, amount(MaterialClass.pureDana), '2');
    await pick(tester, 'Colour', 'Stock blue');
    await type(tester, amount(MaterialClass.colour), '0.05');
    await tester.tap(find.text('Quantities were weighed'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Post production'));
    await tester.pumpAndSettle();
    expect(server.posts('/erp/transactions').single.body!['materials'], [
      {'materialId': 'pure', 'quantity': '2', 'basis': 'MEASURED'},
      {'materialId': 'blue', 'quantity': '0.05', 'basis': 'MEASURED'},
    ]);
  });

  testWidgets('a product nobody has classified cannot be produced', (
    tester,
  ) async {
    final server = await open(tester, TxKind.production);
    await pick(tester, 'Product', 'Old can');
    await type(tester, cans, '4');
    expect(find.textContaining('not marked as pure or recycled'), findsOne);
    await tester.tap(find.text('Post production'));
    await tester.pumpAndSettle();
    expect(server.posts('/erp/transactions'), isEmpty);
  });

  testWidgets('recycling sends what went in and what came out', (tester) async {
    final server = await open(tester, TxKind.recycling);
    await pick(tester, 'Scrap used', 'Stock scrap');
    await type(tester, amount(MaterialClass.scrap), '40.25');
    await tester.tap(find.text('Post recycling'));
    await tester.pumpAndSettle();
    expect(server.posts('/erp/transactions'), isEmpty, reason: 'half of it');
    await pick(tester, 'Recycled dana made', 'Stock own');
    await type(tester, amount(MaterialClass.ownRecycled), '36.125');
    await tester.tap(find.text('Post recycling'));
    await tester.pumpAndSettle();
    final body = server.posts('/erp/transactions').single.body!;
    expect(
      [
        for (final key in [
          'scrapId',
          'scrapQuantity',
          'danaId',
          'danaQuantity',
        ])
          body[key],
      ],
      ['scrap', '40.25', 'own', '36.125'],
    );
    expect(body.containsKey('productId'), isFalse);
  });

  testWidgets('a count of nothing is a count', (tester) async {
    final server = await open(tester, TxKind.materialCount);
    await pick(tester, 'Material', 'Stock blue');
    await type(tester, find.byType(TextField).first, '0');
    await tester.tap(find.text('Post material count'));
    await tester.pumpAndSettle();
    final body = server.posts('/erp/transactions').single.body!;
    expect(body['countedQuantity'], '0');
    expect(body['materialId'], 'blue');
  });
}
