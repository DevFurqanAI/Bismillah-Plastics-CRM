import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/common/widgets/unsaved_changes.dart';

/// Pushes a guarded screen onto a navigator so a back gesture has somewhere to
/// go, and reports whether the screen is still on top.
Future<void> pumpGuard(
  WidgetTester tester, {
  required bool Function() hasChanges,
}) async {
  final navigator = GlobalKey<NavigatorState>();
  await tester.pumpWidget(
    MaterialApp(
      navigatorKey: navigator,
      home: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (context) => UnsavedChangesGuard(
                  hasChanges: hasChanges,
                  child: const Scaffold(body: Text('form')),
                ),
              ),
            ),
            child: const Text('open'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
  expect(find.text('form'), findsOneWidget);
}

void main() {
  testWidgets('a clean form closes on back without asking', (tester) async {
    await pumpGuard(tester, hasChanges: () => false);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();

    expect(find.text('Discard unsaved changes?'), findsNothing);
    expect(find.text('form'), findsNothing, reason: 'should have closed');
  });

  testWidgets('a dirty form asks and stays put when kept', (tester) async {
    await pumpGuard(tester, hasChanges: () => true);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('Discard unsaved changes?'), findsOneWidget);

    await tester.tap(find.text('Keep editing'));
    await tester.pumpAndSettle();
    expect(find.text('form'), findsOneWidget, reason: 'must not lose the form');
  });

  testWidgets('a dirty form closes once discarding is confirmed', (
    tester,
  ) async {
    await pumpGuard(tester, hasChanges: () => true);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Discard'));
    await tester.pumpAndSettle();

    expect(find.text('form'), findsNothing);
  });

  testWidgets('dirtiness is read at the moment of the gesture, not at build', (
    tester,
  ) async {
    // The whole reason canPop is false: a form's text fields do not rebuild the
    // guard as they are typed into, so a value captured at build time would
    // describe the form as it was.
    var dirty = false;
    await pumpGuard(tester, hasChanges: () => dirty);

    dirty = true; // as if the user typed, with no rebuild in between
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();

    expect(find.text('Discard unsaved changes?'), findsOneWidget);
  });
}
