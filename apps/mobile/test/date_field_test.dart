import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/common/business_date.dart';
import 'package:mobile/src/common/widgets/date_field.dart';
import 'package:mobile/src/common/widgets/period_chips.dart';

void main() {
  testWidgets('a date is shown, picked and typed as 01 Jan 2027', (
    tester,
  ) async {
    var value = '2026-03-02';
    await tester.pumpWidget(
      MaterialApp(
        home: StatefulBuilder(
          builder: (context, setState) => Scaffold(
            body: BusinessDateField(
              value: value,
              onChanged: (day) => setState(() => value = day),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('02 Mar 2026'));
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.edit_outlined));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(TextField, '02 Mar 2026'), findsOneWidget);
    // Day first: this is 4 May, not 5 April.
    await tester.enterText(find.byType(TextField), '04/05/2026');
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    expect(value, '2026-05-04');
    expect(find.text('04 May 2026'), findsOneWidget);
  });

  testWidgets('a custom period opens and reads the same way', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: PeriodChips(
            value: const Period.custom(DateRange('2026-03-02', '2026-03-09')),
            onChanged: (_) {},
          ),
        ),
      ),
    );
    await tester.ensureVisible(find.text('02 Mar 2026 to 09 Mar 2026'));
    await tester.tap(find.text('02 Mar 2026 to 09 Mar 2026'));
    await tester.pumpAndSettle();
    expect(find.textContaining('02 Mar 2026'), findsWidgets);
    expect(tester.takeException(), isNull);
  });
}
