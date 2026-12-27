import 'package:flutter/material.dart';

import '../business_date.dart';

/// Picks a business date no later than today in Karachi, which is what the
/// server accepts, whatever the phone's own clock or time zone says.
class BusinessDateField extends StatelessWidget {
  const BusinessDateField({
    super.key,
    required this.value,
    required this.onChanged,
    this.label = 'Date *',
    this.enabled = true,
    this.errorText,
  });

  final String value;
  final ValueChanged<String> onChanged;
  final String label;
  final bool enabled;
  final String? errorText;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: InkWell(
      onTap: enabled
          ? () async {
              final picked = await showDatePicker(
                context: context,
                initialDate: BusinessDate.calendar(value),
                firstDate: DateTime(2000),
                lastDate: BusinessDate.calendar(BusinessDate.today()),
              );
              if (picked != null) onChanged(BusinessDate.fromCalendar(picked));
            }
          : null,
      child: InputDecorator(
        decoration: InputDecoration(
          labelText: label,
          border: const OutlineInputBorder(),
          errorText: errorText,
          suffixIcon: const Icon(Icons.calendar_today_outlined, size: 18),
        ),
        child: Text(BusinessDate.display(value)),
      ),
    ),
  );
}
