import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/api/submission.dart';
import 'package:mobile/src/auth/auth_controller.dart';
import 'package:mobile/src/masters/master_models.dart';
import 'package:mobile/src/masters/screens/master_form_screen.dart';
import 'package:mobile/src/registers/register_models.dart';
import 'package:mobile/src/registers/screens/register_form_screen.dart';

import 'support/fake_server.dart';

/// The real master and register forms, new and existing. The shared guard has
/// its own tests; what failed was the form telling it that nothing had changed.
void main() {
  final record = {
    'id': 'r1',
    'name': 'Old name',
    'notes': '',
    'isActive': true,
    'revision': 1,
  };
  final forms = <String, Widget>{
    for (final kind in MasterKind.values) ...{
      'new ${kind.name}': MasterFormScreen(kind: kind),
      'existing ${kind.name}': MasterFormScreen(
        kind: kind,
        existing: parseMaster(kind, {
          ...record,
          if (kind == MasterKind.products) ...{
            'size': '',
            'sellingPrice': '10',
            'costPrice': null,
            'lowStockThreshold': null,
          } else ...{
            'contactName': '',
            'phone': '',
            'email': '',
            'address': '',
            'city': '',
          },
        }),
      ),
    },
    for (final kind in RegisterKind.values)
      'new ${kind.name}': RegisterFormScreen(kind: kind),
    'existing employees': const RegisterFormScreen(
      kind: RegisterKind.employees,
      existing: Employee(
        id: 'r1',
        name: 'Old name',
        isActive: true,
        revision: 1,
        phone: '',
        address: '',
        joiningDate: '2021-03-04',
        designation: '',
        employmentType: '',
        notes: '',
      ),
    ),
  };

  Future<FakeServer> open(
    WidgetTester tester,
    Widget form, {
    Reply Function(Seen request)? onPost,
  }) async {
    tester.view.physicalSize = const Size(400, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final server = FakeServer(
      (request) => switch ((request.method, request.path)) {
        (_, '/auth/me') => Reply(200, identity()),
        (_, '/access/me') => const Reply(200, allPermissions),
        ('GET', _) => Reply(200, pageOf(const [])),
        ('POST', _) when onPost != null => onPost(request),
        _ => Reply(200, {
          'data': {
            ...record,
            'name': 'New name',
            'size': '',
            'sellingPrice': '10',
          },
        }),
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
        child: MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute<void>(builder: (_) => form),
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    expect(find.byWidget(form), findsOneWidget);
    return server;
  }

  Future<void> systemBack(WidgetTester tester) async {
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
  }

  Future<void> appBarBack(WidgetTester tester) async {
    await tester.tap(find.byType(BackButton));
    await tester.pumpAndSettle();
  }

  // The form keeps its spinner behind the question, so nothing ever settles.
  Future<void> untilAsked(WidgetTester tester) async {
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  const question = 'Discard unsaved changes?';
  final name = find.byType(TextFormField).first;

  for (final MapEntry(key: label, value: form) in forms.entries) {
    group(label, () {
      for (final (way, back) in [
        ('system Back', systemBack),
        ('the app bar', appBarBack),
      ]) {
        testWidgets('$way asks before losing the first edit', (tester) async {
          await open(tester, form);
          await tester.enterText(name, 'Typed');
          await back(tester);
          expect(find.text(question), findsOneWidget);
          await tester.tap(find.text('Keep editing'));
          await tester.pumpAndSettle();
          expect(find.text('Typed'), findsOneWidget);
          await back(tester);
          await tester.tap(find.text('Discard'));
          await tester.pumpAndSettle();
          expect(find.byWidget(form), findsNothing);
        });

        testWidgets('$way leaves an untouched form', (tester) async {
          await open(tester, form);
          await back(tester);
          expect(find.text(question), findsNothing);
          expect(find.byWidget(form), findsNothing);
        });
      }

      testWidgets('saving closes it without a question', (tester) async {
        final server = await open(tester, form);
        await tester.enterText(name, 'New name');
        await tester.tap(find.byType(FilledButton));
        await tester.pumpAndSettle();
        expect(
          server.seen.where((r) => r.method == 'POST' || r.method == 'PATCH'),
          hasLength(1),
        );
        expect(find.text(question), findsNothing);
        expect(find.byWidget(form), findsNothing);
      });
    });
  }

  for (final kind in MasterKind.values) {
    testWidgets('a lost answer to new ${kind.name} is retried as the same '
        'request', (tester) async {
      var answers = 0;
      final form = MasterFormScreen(kind: kind);
      final server = await open(
        tester,
        form,
        onPost: (_) {
          return ++answers == 1
              ? const Lost()
              : Reply(201, {
                  'data': {'id': 'r1'},
                });
        },
      );
      await tester.enterText(name, 'Once');
      await tester.tap(find.byType(FilledButton));
      await untilAsked(tester);
      expect(find.text('Not confirmed'), findsOneWidget);
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();
      final sent = server.posts('/${kind.path}').toList();
      expect(sent, hasLength(2));
      expect(sent[0].body!['requestId'], isNotEmpty);
      expect(sent[1].body, sent[0].body);
      expect(find.byWidget(form), findsNothing);
    });
  }

  testWidgets(
    'a retry answered while the question is closing leaves no error',
    (tester) async {
      const kind = MasterKind.customers;
      var answers = 0;
      await open(
        tester,
        const MasterFormScreen(kind: kind),
        onPost: (_) => ++answers == 1
            ? const Lost()
            : Reply(201, {
                'data': {'id': 'r1'},
              }),
      );
      await tester.enterText(find.byType(TextFormField).first, 'Once');
      await tester.tap(find.byType(FilledButton));
      await untilAsked(tester);
      final navigator = tester.state<NavigatorState>(
        find.byType(Navigator).last,
      );
      final question = ModalRoute.of(
        tester.element(find.text('Not confirmed')),
      )!;
      await tester.tap(find.text('Try again'));
      for (var i = 0; i < 4; i++) {
        await tester.pump(const Duration(milliseconds: 20));
        // As when the screens beneath change.
        if (navigator.mounted) question.changedExternalState();
      }
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(answers, 2);
    },
  );

  testWidgets('left for later, a new customer cannot be sent again from the '
      'form', (tester) async {
    final form = const MasterFormScreen(kind: MasterKind.customers);
    await open(tester, form, onPost: (_) => const Lost());
    await tester.enterText(name, 'Once');
    await tester.tap(find.byType(FilledButton));
    await untilAsked(tester);
    await tester.tap(find.text('Leave for later'));
    await tester.pumpAndSettle();
    expect(find.byWidget(form), findsNothing);
    expect(find.text('Kept under Unconfirmed entries.'), findsOneWidget);
  });

  testWidgets('a refused new customer stays open to be corrected', (
    tester,
  ) async {
    final form = const MasterFormScreen(kind: MasterKind.customers);
    final server = await open(
      tester,
      form,
      onPost: (_) => Reply.error(400, 'VALIDATION_ERROR'),
    );
    await tester.enterText(name, 'Once');
    for (var i = 0; i < 2; i++) {
      await tester.tap(find.byType(FilledButton));
      await tester.pumpAndSettle();
    }
    expect(find.byWidget(form), findsOneWidget);
    final sent = server.posts('/customers').toList();
    expect(sent[0].body!['requestId'], isNot(sent[1].body!['requestId']));
  });

  testWidgets('a switch counts as a change too', (tester) async {
    await open(tester, forms['existing employees']!);
    await tester.tap(find.byType(Switch));
    await tester.pumpAndSettle();
    await systemBack(tester);
    expect(find.text(question), findsOneWidget);
  });
}
