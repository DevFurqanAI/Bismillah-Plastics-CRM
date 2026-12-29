import 'package:flutter/material.dart';

import '../business_date.dart';
import 'date_field.dart';

/// Chooses the days a screen covers: a preset, or any two dates.
///
/// With [allowAll] there is also a way to have no limit, which is null.
class PeriodChips extends StatelessWidget {
  const PeriodChips({
    super.key,
    required this.value,
    required this.onChanged,
    this.allowAll = false,
    this.labelOf,
    this.padding = EdgeInsets.zero,
  });

  final Period? value;
  final ValueChanged<Period?> onChanged;
  final bool allowAll;

  /// Rewords a choice, for reports that are "as of" the end of a period.
  final String Function(String label)? labelOf;
  final EdgeInsets padding;

  Future<void> _custom(BuildContext context) async {
    final current = value?.range;
    final picked = await showDateRangePicker(
      context: context,
      calendarDelegate: const BusinessCalendar(),
      fieldStartHintText: BusinessCalendar.hint,
      fieldEndHintText: BusinessCalendar.hint,
      keyboardType: TextInputType.text,
      firstDate: DateTime(2000),
      lastDate: BusinessDate.calendar(BusinessDate.today()),
      initialDateRange: current == null
          ? null
          : DateTimeRange(
              start: BusinessDate.calendar(current.from),
              end: BusinessDate.calendar(current.to),
            ),
    );
    if (picked == null) return;
    onChanged(
      Period.custom(
        DateRange(
          BusinessDate.fromCalendar(picked.start),
          BusinessDate.fromCalendar(picked.end),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final custom = value != null && value!.preset == null;
    String name(String label) => labelOf?.call(label) ?? label;
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: padding,
      child: Row(
        spacing: 8,
        children: [
          if (allowAll)
            ChoiceChip(
              label: const Text('All dates'),
              selected: value == null,
              onSelected: (_) => onChanged(null),
            ),
          for (final preset in DatePreset.values)
            ChoiceChip(
              label: Text(name(preset.label)),
              selected: value?.preset == preset,
              onSelected: (_) => onChanged(Period(preset)),
            ),
          ChoiceChip(
            avatar: custom ? null : const Icon(Icons.date_range, size: 18),
            label: Text(custom ? name(value!.label) : 'Custom'),
            selected: custom,
            onSelected: (_) => _custom(context),
          ),
        ],
      ),
    );
  }
}
