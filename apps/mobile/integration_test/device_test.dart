import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:mobile/main.dart';
import 'package:mobile/src/api/retry_policy.dart';
import 'package:mobile/src/common/widgets/app_shell.dart';

/// The real app on a real Android system, against a throwaway server.
///
/// Started by apps/api/test/device-database.test.mjs, which has entered the
/// factory month in acceptance.mjs except for its last step. That step is done
/// here by touch, through a link the server half can cut. Storage, keyboard,
/// networking and navigation are the platform's own.
const _host = String.fromEnvironment('API_BASE_URL');

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  Future<String> control(String what) async {
    final request = await HttpClient().getUrl(
      Uri.parse('${Uri.parse(_host).origin}/_$what'),
    );
    return utf8.decodeStream(await request.close());
  }

  testWidgets('a working day on the phone', timeout: Timeout.none, (
    tester,
  ) async {
    /// Spinners never settle, so waits for what the user would wait for.
    Future<void> see(Finder finder, [String? what]) async {
      for (var i = 0; i < 150; i++) {
        await tester.pump(const Duration(milliseconds: 100));
        if (finder.evaluate().isNotEmpty) return;
      }
      final shown = find
          .byType(Text)
          .evaluate()
          .map((e) => (e.widget as Text).data)
          .join(' | ');
      fail('never saw ${what ?? finder}: $shown');
    }

    Future<void> tap(Finder finder) async {
      await see(finder);
      await tester.ensureVisible(finder.last);
      await tester.pump(const Duration(milliseconds: 400));
      await tester.tap(finder.last);
      await tester.pump(const Duration(milliseconds: 500));
    }

    Future<void> type(Finder field, String text) async {
      await see(field);
      await tester.ensureVisible(field);
      await tester.enterText(field, text);
      await tester.pump(const Duration(milliseconds: 100));
    }

    Finder field(String label) => find.byWidgetPredicate(
      (w) => w is TextField && (w.decoration?.labelText ?? '') == label,
    );
    Future<void> step(String name) =>
        control('log?${Uri.encodeComponent(name)}');

    Future<void> start() async {
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(
        ProviderScope(
          key: UniqueKey(),
          retry: retryRead,
          child: const BismillahCrmApp(),
        ),
      );
    }

    Future<void> open(String label) async {
      while (find.byTooltip('Open navigation menu').evaluate().isEmpty) {
        await tap(find.byTooltip('Back'));
      }
      await tap(find.byTooltip('Open navigation menu'));
      final entry = find.descendant(
        of: find.byType(Drawer),
        matching: find.text(label),
      );
      await tester.scrollUntilVisible(
        entry,
        120,
        scrollable: find
            .descendant(
              of: find.byType(Drawer),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tap(entry);
    }

    Future<void> pick(String label, String choice) async {
      await tap(find.textContaining(label));
      await tap(find.widgetWithText(ListTile, choice));
    }

    Future<void> signIn(String password) async {
      await type(field('Email'), await control('email'));
      await type(field('Password'), password);
      await tap(find.text('Continue'));
    }

    await start();
    await signIn('not the password');
    await see(find.textContaining('Invalid email or password'));
    await step('wrong password refused');
    await signIn(await control('password'));
    await see(find.text('Verify'));
    await type(find.byType(TextField).first, await control('code'));
    if (find.text('Dashboard').evaluate().isEmpty) {
      await tap(find.byType(FilledButton));
    }
    await see(find.text('Dashboard'));
    await step('signed in with password and code');

    Future<void> tour(String as) async {
      for (final group in navGroups) {
        for (final item in group.items) {
          await open(item.label);
          for (
            var i = 0;
            i < 100 &&
                find.byType(CircularProgressIndicator).evaluate().isNotEmpty;
            i++
          ) {
            await tester.pump(const Duration(milliseconds: 100));
          }
          expect(tester.takeException(), isNull, reason: item.label);
          expect(find.textContaining('Try again'), findsNothing);
          await step('$as: ${item.label}');
        }
      }
    }

    await tour('normal');
    // A small phone with the text enlarged. An overflow is an exception here.
    tester.view.physicalSize = const Size(720, 1280);
    tester.view.devicePixelRatio = 2;
    tester.platformDispatcher.textScaleFactorTestValue = 1.5;
    await tour('small, large text');
    tester.view.reset();
    tester.platformDispatcher.clearTextScaleFactorTestValue();
    await tester.pump(const Duration(seconds: 1));

    // Ravi's 60,000: 45,000 to the opening balance, 5,000 handed back.
    await open('Customer payments');
    await tap(find.textContaining('Ravi Traders'));
    await tap(find.text('Allocate to documents'));
    await type(field('Amount'), '45000');
    await tap(find.widgetWithText(FilledButton, 'Allocate'));
    await see(find.byTooltip('Remove allocation'));
    await step('payment allocated');
    await tap(find.text('Refund customer'));
    await type(find.byType(TextField).first, '5000');
    await pick('Account', 'Factory cash');
    await tap(find.text('Record'));
    await see(find.textContaining('10,000.00'), 'the credit left');
    await step('credit refunded');

    Future<void> expense(String category, String amount, String account) async {
      await open('Expenses');
      await tap(find.byType(FloatingActionButton));
      await pick('Category', category);
      await type(
        find.byWidgetPredicate(
          (w) =>
              w is TextField &&
              (w.decoration?.labelText ?? '').startsWith('Amount'),
        ),
        amount,
      );
      await pick('Payment account', account);
      final description = find.byWidgetPredicate(
        (w) =>
            w is TextField &&
            RegExp('Reason').hasMatch(w.decoration?.labelText ?? ''),
      );
      if (description.evaluate().isNotEmpty) {
        await type(description.first, category);
      }
      await tap(find.text('Post expense'));
    }

    // The server records this one and the reply never arrives. The app is then
    // killed and opened again before it is settled.
    await control('lose');
    await expense('Electricity', '18000', 'Factory cash');
    await see(find.text('Not confirmed'));
    await step('reply lost after posting');
    await tap(find.text('Leave for later'));
    await start();
    await see(find.text('Dashboard'));
    await step('reopened still signed in');
    await tap(find.text('1 entry is not confirmed'));
    await tap(find.text('Finish'));
    await see(find.textContaining('is saved'));
    await step('unconfirmed entry finished');

    await expense('Transport', '4500', 'Meezan current account');
    await see(find.textContaining('4,500.00'));
    await step('expense posted');

    // Cans from pure dana: recycled dana is not even offered.
    await open('Production');
    await tap(find.byType(FloatingActionButton));
    await pick('Product *', 'Water can 19L (Pure)');
    await see(find.textContaining('Pure dana *'));
    expect(find.textContaining('Recycled dana,'), findsNothing);
    await type(field('Number of cans *'), '10');
    await pick('Pure dana *', 'HDPE granules');
    await type(field('Estimated quantity (kg)').first, '11.125');
    // Below the fold, more so while the keyboard is up.
    await tester.scrollUntilVisible(
      find.text('Post production'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tap(find.text('Post production'));
    await see(find.text('Production saved.'));
    await open('Materials');
    await see(find.text('288.875 kg'), 'the granules left');
    await step('cans made and their dana taken out of stock');

    // Android's own Back button, on a form that was just typed into.
    await open('Customers');
    await tap(find.byType(FloatingActionButton));
    await type(field('Name *'), 'Once Traders');
    await control('back');
    await see(find.text('Discard unsaved changes?'));
    await tap(find.text('Keep editing'));
    await see(find.text('Once Traders'));
    await step('Back asks before losing a form');
    await control('lose');
    await tester.scrollUntilVisible(
      find.text('Create customer'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tap(find.text('Create customer'));
    await see(find.text('Not confirmed'));
    await tap(find.text('Try again'));
    await see(find.text('Customer created.'));
    await step('customer created once after a lost answer');
    await tap(find.byType(FloatingActionButton));
    await see(field('Name *'));
    await control('back');
    await tester.pump(const Duration(seconds: 1));
    expect(field('Name *'), findsNothing, reason: 'nothing was typed');

    // Settings has no screen beneath it: Back would leave the app.
    await open('Settings');
    await type(field('Phone'), '0311');
    await control('back');
    await see(find.text('Discard unsaved changes?'));
    await tap(find.text('Keep editing'));
    await open('Customers');
    await see(find.text('Discard unsaved changes?'));
    await tap(find.text('Discard'));
    await see(find.byType(FloatingActionButton));
    await step('settings ask before losing an edit');

    // No connection at all, then back.
    await control('down');
    await open('Customers');
    await tap(find.byTooltip('Open navigation menu'));
    await tester.pump(const Duration(seconds: 1));
    await start();
    await tester.pump(const Duration(seconds: 6));
    expect(tester.takeException(), isNull);
    expect(field('Email'), findsNothing, reason: 'offline is not signed out');
    await control('up');
    await start();
    // The balances are below the charts, and are only built when scrolled to.
    await see(find.text('Performance'));
    await tester.scrollUntilVisible(
      find.textContaining('170,800'),
      200,
      scrollable: find
          .byWidgetPredicate(
            (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
          )
          .first,
    );
    await see(find.textContaining('170,800'), 'closing cash');
    await see(find.textContaining('345,500'), 'closing bank');
    await step('dashboard shows closing cash and bank');

    await tap(find.byTooltip('Open navigation menu'));
    await see(find.byType(Drawer));
    await control('back');
    // It slides away. Had Back left the app instead, it would stay open.
    for (var i = 0; i < 50 && find.byType(Drawer).evaluate().isNotEmpty; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(find.byType(Drawer), findsNothing);
    await step('Back closes the menu');

    await open('Customer ledgers');
    await tap(find.textContaining('Chenab Stores'));
    await see(find.textContaining('26,640'), 'the closing balance');
    await step('statement shows the closing balance');

    Future<void> shared(String what) async {
      expect(await control('share'), 'shown', reason: what);
      await tester.pump(const Duration(seconds: 1));
      expect(find.textContaining('could not be shared'), findsNothing);
      await step('$what opens the share sheet');
    }

    await tap(find.byTooltip('Share'));
    await tap(find.text('Statement as PDF'));
    await shared('a statement as PDF');
    await tap(find.byTooltip('Share'));
    await tap(find.text('Statement as CSV'));
    await shared('a statement as CSV');
    await open('Invoices');
    await tap(find.textContaining('Chenab Stores'));
    await tap(find.byTooltip('Share or print invoice'));
    await shared('an invoice');

    await open('Invoices');
    await tap(find.text('Filter and sort'));
    await tap(find.text('Yesterday'));
    await tap(find.text('Apply'));
    await see(find.text('Filters (1)'));
    await step('a list is filtered by date');

    while (find.byTooltip('Open navigation menu').evaluate().isEmpty) {
      await tap(find.byTooltip('Back'));
    }
    await tap(find.byTooltip('Open navigation menu'));
    await tap(find.text('Sign out'));
    if (find.byType(AlertDialog).evaluate().isNotEmpty) {
      await tap(find.text('Sign out'));
    }
    await see(field('Email'));
    await start();
    await see(field('Email'));
    await step('signed out and stays signed out');
  });

  tearDownAll(() async {
    final results = IntegrationTestWidgetsFlutterBinding.instance.results;
    await control(
      'done?${Uri.encodeComponent(results.values.every((r) => r == 'success') ? 'passed' : '$results')}',
    );
  });
}
