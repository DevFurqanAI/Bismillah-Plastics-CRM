import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/main.dart';
import 'package:mobile/src/api/submission.dart';
import 'package:mobile/src/auth/auth_controller.dart';
import 'package:mobile/src/router.dart';

import 'support/fake_server.dart';

/// Every screen on a small phone with enlarged text. An overflow hides a button
/// or a figure, and Flutter reports it as an exception.
///
/// support/month.json holds what the real server answered after the fictional
/// month in apps/api/test/acceptance.mjs.
void main() {
  final month = jsonDecode(
    File('test/support/month.json').readAsStringSync(),
  ) as Map<String, dynamic>;
  final kinds = month['kinds'] as Map<String, dynamic>;
  final ids = month['ids'] as Map<String, dynamic>;
  String id(String name) => (ids[name] as Map)['id'] as String;
  const none = {
    'data': <Object>[],
    'meta': {'page': 1, 'pageSize': 20, 'total': 0, 'totalPages': 0},
  };
  Reply reply(Seen request) {
    if (request.path == '/erp/transactions') {
      return Reply(200, kinds[request.query['kind']] ?? none);
    }
    return Reply(200, month[request.path] ?? none);
  }

  final screens = [
    for (final path in [
      '',
      'customers',
      'customers/new',
      'customers/${id('chenab')}',
      'suppliers',
      'products',
      'products/new',
      'products/${id('jerry')}',
      'materials',
      'materials/new',
      'materials/opening',
      'materials/report',
      'materials/${id('granules')}',
      'registers/accounts',
      'registers/employees',
      'registers/expense-categories',
      'invoices',
      'invoices/new',
      'invoices/${id('sale')}',
      'receipts',
      'inventory',
      'inventory/opening',
      'reports',
      'profit-loss',
      'ledgers/customers',
      'ledgers/suppliers',
      'ledgers/customers/${id('chenab')}',
      'ledgers/suppliers/${id('faisal')}',
      'ledgers/accounts/${id('cash')}',
      'open-items/customers/${id('chenab')}',
      'customer-prices/${id('chenab')}',
      'settings',
      'administration',
      'unconfirmed',
      for (final kind in kinds.keys) ...[
        'transactions/$kind',
        'transactions/detail/${((kinds[kind] as Map)['data'] as List).first['id']}',
      ],
    ])
      '/$path',
  ];

  // The font tests use by default is far wider than the one on a phone.
  setUpAll(() async {
    final fonts =
        '${Platform.environment['FLUTTER_ROOT']}/bin/cache/artifacts/material_fonts';
    final roboto = FontLoader('Roboto');
    for (final weight in ['Regular', 'Medium', 'Bold']) {
      roboto.addFont(
        File('$fonts/Roboto-$weight.ttf')
            .readAsBytes()
            .then((bytes) => ByteData.view(bytes.buffer)),
      );
    }
    await roboto.load();
  });

  for (final (size, scale) in [
    (const Size(360, 640), 1.5),
    (const Size(320, 568), 1.3),
    (const Size(640, 360), 1.0),
  ]) {
    testWidgets('every screen fits ${size.width}x${size.height} at $scale', (
      tester,
    ) async {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = scale;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      final server = FakeServer(reply);
      final app = ProviderContainer(
        retry: (_, _) => null,
        overrides: [
          transportProvider.overrideWithValue(server),
          sessionStoreProvider.overrideWithValue(
            MemorySessionStore(signedIn()),
          ),
          submissionStoreProvider.overrideWithValue(MemorySubmissionStore()),
        ],
      );
      addTearDown(app.dispose);
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: app,
          child: const BismillahCrmApp(),
        ),
      );
      final wrong = <String>[];
      final original = FlutterError.onError;
      var path = '';
      FlutterError.onError = (details) => wrong.add(
        '$path: ${details.exceptionAsString().split('\n').first} '
        '${details.toString().split('\n').where((l) => l.contains('file:///')).take(1).join()}',
      );
      var forms = 0;
      // What is below the fold is laid out only when it is reached.
      Future<void> scroll() async {
        for (var i = 0; i < 6; i++) {
          final list = find.byType(Scrollable).hitTestable();
          if (list.evaluate().isEmpty) break;
          await tester.drag(
            list.last,
            const Offset(0, -400),
            warnIfMissed: false,
          );
          await tester.pump(const Duration(milliseconds: 100));
        }
      }

      try {
        for (path in screens) {
          app.read(routerProvider).go(path);
          for (var i = 0; i < 8; i++) {
            await tester.pump(const Duration(milliseconds: 120));
          }
          if (find.text('Try again').evaluate().isNotEmpty) {
            wrong.add('$path: did not load');
          }
          await scroll();
          // Forms that are opened by a button, not by an address.
          for (final button in [
            find.byType(FloatingActionButton),
            find.text('Allocate to documents'),
            find.textContaining(RegExp('^Return goods')),
          ]) {
            if (button.hitTestable().evaluate().isEmpty) continue;
            final from = path;
            path = '$from, form';
            await tester.tap(button.hitTestable().first);
            for (var i = 0; i < 6; i++) {
              await tester.pump(const Duration(milliseconds: 120));
            }
            await scroll();
            forms++;
            await tester.binding.handlePopRoute();
            for (var i = 0; i < 6; i++) {
              await tester.pump(const Duration(milliseconds: 120));
            }
            path = from;
          }
        }
      } finally {
        FlutterError.onError = original;
      }
      expect(server.seen.length, greaterThan(30));
      expect(forms, greaterThan(10));
      expect(wrong.toSet().join('\n'), isEmpty);
    });
  }
}
