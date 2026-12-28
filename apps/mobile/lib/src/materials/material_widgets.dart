import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';

import '../common/money.dart';
import '../common/paged_query.dart';
import '../common/widgets/line_editor.dart';
import '../common/widgets/record_picker.dart';
import '../registers/register_models.dart';
import 'material_models.dart';
import 'material_repository.dart';

/// A material already on screen, chosen for a form opened from it.
PickedRecord pickedMaterial(StockMaterial row) => PickedRecord(
  row.id,
  row.name,
  detail: '${row.classification.label} · ${measure(row.quantity, row.unit)}',
  unit: row.unit,
);

/// Chooses a material of the given classes. With one class the server does the
/// filtering; a bill leaves out only the class that cannot be bought.
class MaterialPickerField extends StatelessWidget {
  const MaterialPickerField({
    super.key,
    required this.label,
    required this.value,
    required this.onChanged,
    this.classes,
    this.optional = false,
    this.includeInactive = false,
    this.enabled = true,
  });

  final String label;
  final PickedRecord? value;
  final ValueChanged<PickedRecord?> onChanged;
  final List<MaterialClass>? classes;
  final bool optional;
  final bool includeInactive;
  final bool enabled;

  @override
  Widget build(BuildContext context) => PickerField(
    label: label,
    noun: 'material',
    value: value,
    optional: optional,
    enabled: enabled,
    onChanged: onChanged,
    load: (ref, search, page) async {
      final only = classes?.length == 1 ? classes!.single : null;
      final found = await ref
          .read(materialRepositoryProvider)
          .list(
            ListQuery(
              search: search,
              status: includeInactive ? 'all' : 'active',
              filters: {
                if (only != null)
                  'classification': FilterValue(only.wire, only.label),
              },
            ),
            page,
          );
      return found
          .where((row) => classes?.contains(row.classification) ?? true)
          .map(pickedMaterial);
    },
  );
}

/// A quantity in the material's own unit.
class QuantityField extends StatelessWidget {
  const QuantityField({
    super.key,
    required this.controller,
    required this.label,
    required this.onChanged,
    this.unit,
    this.enabled = true,
    this.helper,
    this.dense = false,
    this.signed = false,
  });

  final TextEditingController controller;
  final String label;
  final MaterialUnit? unit;
  final bool enabled;
  final String? helper;
  final bool dense;

  /// Whether a minus sign may be typed, to take stock away.
  final bool signed;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.only(bottom: dense ? 0 : 16),
    child: TextField(
      controller: controller,
      enabled: enabled,
      keyboardType: TextInputType.numberWithOptions(
        decimal: true,
        signed: signed,
      ),
      inputFormatters: [
        signed
            ? (unit ?? MaterialUnit.kg).signedInput
            : (unit ?? MaterialUnit.kg).input,
      ],
      decoration: InputDecoration(
        labelText: unit == null ? label : '$label (${unit!.label})',
        helperText: helper,
        helperMaxLines: 3,
        border: const OutlineInputBorder(),
        isDense: dense,
      ),
      onChanged: (_) => onChanged(),
    ),
  );
}

/// A material or service on a purchase bill, before it is sent.
class SupplyDraft {
  SupplyDraft({this.service = false});

  /// Something bought that is not kept in stock.
  final bool service;

  /// The material, or for a service its expense category.
  PickedRecord? record;
  final quantity = TextEditingController();
  final rate = TextEditingController();
  final description = TextEditingController();

  Decimal get total => service
      ? Money.typed(rate.text)
      : valueOf(Money.typed(quantity.text), Money.typed(rate.text));

  Map<String, dynamic> toJson() => service
      ? {
          'categoryId': record!.id,
          'description': description.text.trim(),
          'amount': moneyBody(rate.text),
        }
      : {
          'materialId': record!.id,
          'quantity': moneyBody(quantity.text),
          'rate': moneyBody(rate.text),
        };

  String get snapshot => [
    service,
    record?.id,
    quantity.text,
    rate.text,
    description.text,
  ].join('/');

  void dispose() {
    quantity.dispose();
    rate.dispose();
    description.dispose();
  }
}

/// Why these lines cannot be saved yet, or null.
String? supplyProblem(List<SupplyDraft> lines) {
  if (lines.isEmpty) return 'Add at least one material or service.';
  for (final line in lines) {
    if (line.service) {
      if (line.record == null ||
          line.description.text.trim().isEmpty ||
          line.total <= Decimal.zero) {
        return 'Every service needs a category, description and amount.';
      }
      continue;
    }
    if (line.record == null ||
        Money.typed(line.quantity.text) <= Decimal.zero ||
        Money.typed(line.rate.text) <= Decimal.zero) {
      return 'Every material needs a quantity and rate.';
    }
    if (line.total <= Decimal.zero) {
      return 'A line is worth less than one paisa. Check its quantity and '
          'rate.';
    }
  }
  final materials = [
    for (final line in lines)
      if (!line.service) line.record!.id,
  ];
  return materials.toSet().length == materials.length
      ? null
      : 'Each material can appear only once. Combine the duplicate lines.';
}

class SupplyEditor extends StatelessWidget {
  const SupplyEditor({
    super.key,
    required this.line,
    required this.enabled,
    required this.onChanged,
    required this.onRemove,
  });

  final SupplyDraft line;
  final bool enabled;
  final VoidCallback onChanged;
  final VoidCallback onRemove;

  void _pick(PickedRecord? value) {
    // Half a bag is a quantity; half a piece is not.
    if (value?.unit == MaterialUnit.piece) line.quantity.clear();
    line.record = value;
    onChanged();
  }

  @override
  Widget build(BuildContext context) {
    final rate = TextField(
      controller: line.rate,
      enabled: enabled,
      keyboardType: const TextInputType.numberWithOptions(decimal: true),
      inputFormatters: [moneyInput],
      decoration: InputDecoration(
        labelText: line.service
            ? 'Amount (PKR)'
            : 'Rate per ${line.record?.unit?.one ?? 'unit'}',
        border: const OutlineInputBorder(),
        isDense: true,
      ),
      onChanged: (_) => onChanged(),
    );
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          children: [
            Row(
              children: [
                Expanded(
                  child: line.service
                      ? RegisterPickerField(
                          kind: RegisterKind.expenseCategories,
                          label: 'Expense category',
                          value: line.record,
                          enabled: enabled,
                          onChanged: _pick,
                        )
                      : MaterialPickerField(
                          label: 'Material',
                          classes: MaterialClass.bought,
                          value: line.record,
                          enabled: enabled,
                          onChanged: _pick,
                        ),
                ),
                IconButton(
                  onPressed: enabled ? onRemove : null,
                  icon: const Icon(Icons.delete_outline),
                  tooltip: 'Remove line',
                ),
              ],
            ),
            if (line.service) ...[
              TextField(
                controller: line.description,
                enabled: enabled,
                maxLength: 160,
                decoration: const InputDecoration(
                  labelText: 'Description',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
                onChanged: (_) => onChanged(),
              ),
              const SizedBox(height: 8),
              rate,
            ] else
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: QuantityField(
                      controller: line.quantity,
                      label: 'Quantity',
                      unit: line.record?.unit,
                      enabled: enabled,
                      dense: true,
                      onChanged: onChanged,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(child: rate),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

/// Something that names a class, and offers a choice of several.
class ClassDropdown extends StatelessWidget {
  const ClassDropdown({
    super.key,
    required this.label,
    required this.value,
    required this.options,
    required this.onChanged,
  });

  final String label;
  final MaterialClass? value;
  final List<MaterialClass> options;
  final ValueChanged<MaterialClass>? onChanged;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: DropdownButtonFormField<MaterialClass>(
      initialValue: value,
      isExpanded: true,
      decoration: InputDecoration(
        labelText: '$label *',
        border: const OutlineInputBorder(),
      ),
      items: [
        for (final option in options)
          DropdownMenuItem(value: option, child: Text(option.label)),
      ],
      onChanged: onChanged == null ? null : (next) => onChanged!(next!),
    ),
  );
}
