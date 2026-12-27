import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/main.dart';
import 'package:mobile/src/api/submission.dart';
import 'package:mobile/src/auth/auth_controller.dart';
import 'package:mobile/src/router.dart';

import 'support/fake_server.dart';

/// The real settings screen inside the real app: it is opened from the menu, so
/// it has no screen beneath it, and it stays open after saving.
void main() {
  const question = 'Discard unsaved changes?';
  Finder field(String label) => find.byWidgetPredicate(
    (w) => w is TextField && w.decoration?.labelText == label,
  );
  final phone = field('Phone');

  late ProviderContainer app;
  late FakeServer server;
  late bool leftApp;
  late bool claimsBack;
  var refuse = false;

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 12; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> open(WidgetTester tester) async {
    tester.view.physicalSize = const Size(400, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    leftApp = refuse = claimsBack = false;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'SystemNavigator.pop') leftApp = true;
        if (call.method == 'SystemNavigator.setFrameworkHandlesBack') {
          claimsBack = call.arguments as bool;
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );
    var stored = <String, dynamic>{
      'name': 'Old Plastics',
      'phone': '0300',
      'email': '',
      'address': '',
      'invoiceFooter': '',
      'revision': 1,
    };
    server = FakeServer((request) {
      switch ((request.method, request.path)) {
        case (_, '/auth/me'):
          return Reply(200, identity());
        case (_, '/access/me'):
          return const Reply(200, allPermissions);
        case ('PATCH', '/erp/settings'):
          if (refuse) return Reply.error(409, 'STALE_RECORD');
          stored = {...request.body!, 'revision': stored['revision'] + 1};
          return Reply(200, {'data': stored});
        case (_, '/erp/settings'):
          return Reply(200, {'data': stored});
        case ('POST', '/auth/logout'):
          return const Reply(204);
      }
      return Reply(200, pageOf(const []));
    });
    app = ProviderContainer(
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
    // As on a device; until then Flutter tells the system nothing about Back.
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settle(tester);
    app.read(routerProvider).go('/settings');
    await settle(tester);
    expect(phone, findsOneWidget);
    // Otherwise a real Android leaves the app without asking it.
    expect(claimsBack, isTrue);
  }

  String path() =>
      app.read(routerProvider).routerDelegate.currentConfiguration.uri.path;

  Future<void> back(WidgetTester tester) async {
    // Finishes only once a question is answered, so it is not waited for.
    unawaited(tester.binding.handlePopRoute());
    await settle(tester);
  }

  Future<void> menu(WidgetTester tester, String label) async {
    await tester.tap(find.byTooltip('Open navigation menu'));
    await settle(tester);
    await tester.tap(
      find.descendant(of: find.byType(Drawer), matching: find.text(label)),
    );
    await settle(tester);
  }

  Future<void> answer(WidgetTester tester, String button) async {
    expect(find.text(question), findsOneWidget);
    await tester.tap(find.text(button));
    await settle(tester);
    expect(find.text(question), findsNothing);
  }

  Future<void> save(WidgetTester tester) async {
    await tester.tap(find.text('Save settings'));
    await settle(tester);
  }

  testWidgets('Back leaves untouched settings', (tester) async {
    await open(tester);
    await back(tester);
    expect(tester.takeException(), isNull);
    expect(find.text(question), findsNothing);
    expect(leftApp, isTrue, reason: 'like Back on every other menu screen');
  });

  testWidgets('Back asks about the very first edit', (tester) async {
    await open(tester);
    await tester.enterText(phone, '0311');
    await back(tester);
    await answer(tester, 'Keep editing');
    expect(leftApp, isFalse);
    expect(find.text('0311'), findsOneWidget);
    await back(tester);
    await answer(tester, 'Discard');
    expect(tester.takeException(), isNull);
    expect(leftApp, isTrue);
  });

  testWidgets('Back while being asked keeps the form', (tester) async {
    await open(tester);
    await tester.enterText(phone, '0311');
    await back(tester);
    expect(find.text(question), findsOneWidget);
    await back(tester);
    expect(find.text(question), findsNothing);
    expect(leftApp, isFalse);
    expect(find.text('0311'), findsOneWidget);
  });

  testWidgets('the menu leaves untouched settings', (tester) async {
    await open(tester);
    await menu(tester, 'Customers');
    expect(find.text(question), findsNothing);
    expect(path(), '/customers');
  });

  testWidgets('the menu asks before losing an edit', (tester) async {
    await open(tester);
    await tester.enterText(phone, '0311');
    await menu(tester, 'Customers');
    await answer(tester, 'Keep editing');
    expect(path(), '/settings');
    expect(find.text('0311'), findsOneWidget);
    await menu(tester, 'Customers');
    await answer(tester, 'Discard');
    expect(path(), '/customers');
    // Coming back starts from what is saved.
    app.read(routerProvider).go('/settings');
    await settle(tester);
    expect(find.text('0300'), findsOneWidget);
    await menu(tester, 'Customers');
    expect(path(), '/customers');
  });

  testWidgets('undoing an edit by hand leaves nothing to ask', (tester) async {
    await open(tester);
    await tester.enterText(phone, '0311');
    await tester.enterText(phone, '0300');
    await menu(tester, 'Customers');
    expect(path(), '/customers');
  });

  testWidgets('saved settings can be left, and edited again', (tester) async {
    await open(tester);
    await tester.enterText(phone, '0311');
    await save(tester);
    expect(find.text('Settings saved.'), findsOneWidget);
    await tester.enterText(phone, '0322');
    await menu(tester, 'Customers');
    await answer(tester, 'Keep editing');
    await save(tester);
    expect(
      server.seen.where((r) => r.method == 'PATCH').last.body!['revision'],
      2,
    );
    await menu(tester, 'Customers');
    expect(find.text(question), findsNothing);
    expect(path(), '/customers');
  });

  testWidgets('a refused save still counts as unsaved', (tester) async {
    await open(tester);
    await tester.enterText(phone, '0311');
    refuse = true;
    await save(tester);
    await menu(tester, 'Customers');
    await answer(tester, 'Keep editing');
    expect(path(), '/settings');
  });

  testWidgets('signing out is never held up', (tester) async {
    await open(tester);
    await tester.enterText(phone, '0311');
    await tester.tap(find.text('Sign out'));
    await settle(tester);
    expect(find.text(question), findsNothing);
    expect(path(), '/login');
  });
}
