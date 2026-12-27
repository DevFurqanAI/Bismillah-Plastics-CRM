import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/api/retry_policy.dart';
import 'package:mobile/src/api/submission.dart';
import 'package:mobile/src/auth/auth_controller.dart';
import 'package:mobile/src/common/money.dart';
import 'package:mobile/src/masters/master_models.dart';
import 'package:mobile/src/masters/master_repository.dart';
import 'package:mobile/src/sales/screens/invoice_detail_screen.dart';

import 'support/fake_server.dart';

const invoiceId = '11111111-1111-4111-8111-111111111111';

Map<String, dynamic> invoice({String received = '0'}) => {
  'id': invoiceId,
  'number': 5,
  'customerId': '22222222-2222-4222-8222-222222222222',
  'customerName': 'Fictional Traders',
  'date': '2026-12-26T00:00:00.000Z',
  'state': 'POSTED',
  'subtotal': '100',
  'discount': '0',
  'charges': '0',
  'total': '100',
  'received': received,
  'notes': '',
  'lines': <Object>[],
  'receipts': <Object>[],
  'reversesId': null,
  'reversal': null,
};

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

Reply session(Seen request) => switch (request.path) {
  '/auth/me' => Reply(200, identity()),
  '/access/me' => const Reply(200, allPermissions),
  _ => Reply.error(404, 'NOT_FOUND'),
};

Map<String, dynamic> product(String name) => {
  'id': name,
  'name': name,
  'notes': '',
  'isActive': true,
  'revision': 1,
  'size': '',
  'sellingPrice': '10',
  'costPrice': null,
  'lowStockThreshold': null,
};

void main() {
  testWidgets('MOB-01: a payment whose reply was lost is retried with the same '
      'key and the same body', (tester) async {
    var lost = false;
    final server = FakeServer((request) {
      if (request.path == '/sales/invoices/$invoiceId') {
        return Reply(200, {'data': invoice()});
      }
      if (request.path == '/erp/registers/accounts') {
        return Reply(200, pageOf([account]));
      }
      if (request.path == '/sales/receipts' && request.method == 'POST') {
        if (!lost) {
          lost = true;
          return const Lost();
        }
        return const Reply(201, {
          'data': {'id': 'r1', 'number': 1, 'amount': '20'},
        });
      }
      return session(request);
    });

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
        child: const MaterialApp(home: InvoiceDetailScreen(id: invoiceId)),
      ),
    );
    await tester.pumpAndSettle();

    Future<void> pay() async {
      await tester.tap(find.text('Record payment'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, '20');
      await tester.pumpAndSettle();
      await tester.tap(find.text('Select account'));
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('Counter cash').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Record'));
      await tester.pumpAndSettle();
    }

    await pay();
    // What a person does next: retry, by whatever means the app offers.
    if (find.text('Try again').evaluate().isNotEmpty) {
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();
    } else {
      await tester.pump(const Duration(seconds: 6));
      await pay();
    }

    final sent = server.posts('/sales/receipts').toList();
    expect(sent, hasLength(2));
    expect(sent[1].body, sent[0].body);
  });

  test('MOB-03: a mistyped code keeps the sign-in open', () async {
    final server = FakeServer((request) {
      if (request.path == '/auth/login') {
        return const Reply(200, {
          'kind': 'verify',
          'challenge': 'c',
          'expiresAt': '2099-01-01T00:00:00.000Z',
        });
      }
      return Reply.error(401, 'INVALID_MFA');
    });
    final container = ProviderContainer(
      retry: (_, _) => null,
      overrides: [
        transportProvider.overrideWithValue(server),
        sessionStoreProvider.overrideWithValue(MemorySessionStore()),
      ],
    );
    addTearDown(container.dispose);
    final auth = container.read(authControllerProvider.notifier);
    await pumpEventQueue();
    await auth.submitPassword(email: 'owner@example.invalid', password: 'x');
    await expectLater(auth.submitMfaCode('000000'), throwsA(anything));
    await pumpEventQueue();
    expect(container.read(authControllerProvider), isA<AuthAwaitingMfa>());
  });

  test('MOB-09: a late page for the old search is thrown away', () async {
    final late = Completer<void>();
    final server = FakeServer((request) async {
      if (request.path != '/products') return session(request);
      if (request.query['search'] == 'new') {
        return Reply(200, pageOf([product('new-1')], pages: 2));
      }
      if (request.query['page'] == '2') {
        await late.future;
        return Reply(200, pageOf([product('old-2')], page: 2, pages: 2));
      }
      return Reply(200, pageOf([product('old-1')], pages: 2));
    });
    final container = ProviderContainer(
      retry: (_, _) => null,
      overrides: [
        transportProvider.overrideWithValue(server),
        sessionStoreProvider.overrideWithValue(MemorySessionStore(signedIn())),
      ],
    );
    addTearDown(container.dispose);
    container.listen(authControllerProvider, (_, _) {});
    await pumpEventQueue();
    final list = masterListProvider(MasterKind.products);
    container.listen(list, (_, _) {});
    await container.read(list.future);
    final more = container.read(list.notifier).loadMore();
    final query = container.read(
      masterQueryProvider(MasterKind.products).notifier,
    );
    query.update(
      container
          .read(masterQueryProvider(MasterKind.products))
          .copyWith(search: 'new'),
    );
    await container.read(list.future);
    late.complete();
    await more;
    await pumpEventQueue();
    expect(container.read(list).value!.items.map((row) => row.name), ['new-1']);
  });

  test('FIN-10: a missing or malformed amount is an error, never zero', () {
    for (final bad in [null, '', 'abc', 'NaN', '1e3', '1,000']) {
      expect(() => Money.parse(bad), throwsA(anything), reason: '$bad');
    }
    expect(Money.parse('-0.10').toString(), '-0.1');
    expect(Money.parseNullable(null), isNull);
    expect(() => Money.parseNullable('abc'), throwsA(anything));
  });

  test('NEW-02: a refused read is asked once, a dropped one again', () async {
    Future<int> asked(Reply reply) async {
      final server = FakeServer(
        (request) async =>
            request.path == '/products' ? reply : session(request),
      );
      final container = ProviderContainer(
        retry: retryRead,
        overrides: [
          transportProvider.overrideWithValue(server),
          sessionStoreProvider.overrideWithValue(
            MemorySessionStore(signedIn()),
          ),
        ],
      );
      container.listen(authControllerProvider, (_, _) {});
      await pumpEventQueue();
      container.listen(masterListProvider(MasterKind.products), (_, _) {});
      await Future<void>.delayed(const Duration(milliseconds: 1500));
      container.dispose();
      return server.seen.where((r) => r.path == '/products').length;
    }

    final counts = await Future.wait([
      asked(Reply.error(403, 'FORBIDDEN')),
      asked(Reply.error(429, 'RATE_LIMITED')),
      asked(const Lost()),
    ]);
    expect(counts.sublist(0, 2), [1, 1]);
    expect(counts[2], greaterThan(1));
  });
}
