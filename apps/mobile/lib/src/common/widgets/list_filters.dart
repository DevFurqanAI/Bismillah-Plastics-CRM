import 'package:flutter/material.dart';

import '../../masters/master_models.dart';
import '../../registers/register_models.dart';
import '../business_date.dart';
import '../money.dart';
import '../paged_query.dart';
import '../../materials/material_widgets.dart';
import 'line_editor.dart';
import 'period_chips.dart';
import 'record_picker.dart';

/// An order a list can be read in.
class SortOption {
  const SortOption(this.label, this.sort, this.direction);

  final String label;
  final String sort;
  final String direction;

  static const documents = [
    SortOption('Newest first', 'date', 'desc'),
    SortOption('Oldest first', 'date', 'asc'),
    SortOption('Highest number first', 'number', 'desc'),
    SortOption('Lowest number first', 'number', 'asc'),
  ];
  static const amounts = [
    SortOption('Largest amount first', 'amount', 'desc'),
    SortOption('Smallest amount first', 'amount', 'asc'),
  ];
  static const names = [
    SortOption('Name, A to Z', 'name', 'asc'),
    SortOption('Name, Z to A', 'name', 'desc'),
  ];
  static const masters = [
    ...names,
    SortOption('Last changed first', 'updatedAt', 'desc'),
  ];
}

/// What one list can be narrowed by. Only what its endpoint accepts and its
/// records have, so nothing is offered that could never match.
class ListFilters {
  const ListFilters({
    required this.sorts,
    this.dates = false,
    this.statuses = const {},
    this.party,
    this.partyKey = 'partyId',
    this.product = false,
    this.material = false,
    this.choices = const {},
    this.employee = false,
    this.category = false,
    this.amount = false,
  });

  final List<SortOption> sorts;
  final bool dates;

  /// The API's value for each status, and its label.
  final Map<String, String> statuses;
  final MasterKind? party;
  final String partyKey;
  final bool product;
  final bool material;

  /// Further choices by the API's name: what to call it, and its values.
  final Map<String, (String, Map<String, String>)> choices;
  final bool employee;
  final bool category;
  final bool amount;

  /// Every query parameter these filters can send.
  Set<String> get parameters => {
    if (dates) ...['from', 'to'],
    if (statuses.isNotEmpty) 'status',
    if (party != null) partyKey,
    if (product) 'productId',
    if (material) 'materialId',
    ...choices.keys,
    if (employee) 'employeeId',
    if (category) 'categoryId',
    if (amount) ...['minAmount', 'maxAmount'],
  };
}

/// Opens the filters of a list. Returns null when closed without applying.
Future<ListQuery?> askFilters(
  BuildContext context,
  ListFilters filters,
  ListQuery query,
) => showModalBottomSheet<ListQuery>(
  context: context,
  isScrollControlled: true,
  showDragHandle: true,
  useSafeArea: true,
  builder: (_) => _FilterSheet(filters: filters, query: query),
);

class _FilterSheet extends StatefulWidget {
  const _FilterSheet({required this.filters, required this.query});

  final ListFilters filters;
  final ListQuery query;

  @override
  State<_FilterSheet> createState() => _FilterSheetState();
}

class _FilterSheetState extends State<_FilterSheet> {
  late final Map<String, FilterValue> _values = {...widget.query.filters};
  late Period? _period = widget.query.period;
  late SortOption _sort = widget.filters.sorts.firstWhere(
    (option) =>
        option.sort == widget.query.sort &&
        option.direction == widget.query.direction,
    // A list with one fixed order keeps it.
    orElse: () =>
        widget.filters.sorts.firstOrNull ??
        SortOption('', widget.query.sort, widget.query.direction),
  );
  late final _min = TextEditingController(text: _values['minAmount']?.value);
  late final _max = TextEditingController(text: _values['maxAmount']?.value);
  String? _amountError;

  @override
  void dispose() {
    _min.dispose();
    _max.dispose();
    super.dispose();
  }

  void _set(String key, FilterValue? value) => setState(
    () => value == null ? _values.remove(key) : _values[key] = value,
  );

  PickedRecord? _picked(String key) {
    final value = _values[key];
    return value == null ? null : PickedRecord(value.value, value.label);
  }

  void _pick(String key, PickedRecord? record) =>
      _set(key, record == null ? null : FilterValue(record.id, record.name));

  void _apply() {
    if (widget.filters.amount) {
      final low = _min.text.trim(), high = _max.text.trim();
      if (low.isNotEmpty &&
          high.isNotEmpty &&
          Money.typed(low) > Money.typed(high)) {
        setState(() => _amountError = 'Enter at least the minimum.');
        return;
      }
      for (final (key, text) in [('minAmount', low), ('maxAmount', high)]) {
        if (text.isEmpty) {
          _values.remove(key);
        } else {
          final body = moneyBody(text);
          _values[key] = FilterValue(body, body);
        }
      }
    }
    Navigator.pop(
      context,
      widget.query.copyWith(
        sort: _sort.sort,
        direction: _sort.direction,
        period: () => _period,
        filters: _values,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final filters = widget.filters;
    final party = filters.party;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Filter and sort',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 16),
            if (filters.sorts.isNotEmpty)
              _dropdown<SortOption>('Order', _sort, {
                for (final option in filters.sorts) option: option.label,
              }, (value) => setState(() => _sort = value)),
            for (final MapEntry(:key, value: (label, options))
                in filters.choices.entries)
              _dropdown<String>(
                label,
                _values[key]?.value ?? '',
                {'': 'All', ...options},
                (value) => _set(
                  key,
                  value.isEmpty ? null : FilterValue(value, options[value]!),
                ),
              ),
            if (filters.dates) ...[
              PeriodChips(
                value: _period,
                allowAll: true,
                onChanged: (value) => setState(() => _period = value),
              ),
              const SizedBox(height: 16),
            ],
            if (filters.statuses.isNotEmpty)
              _dropdown<String>(
                'Status',
                _values['status']?.value ?? '',
                {'': 'All', ...filters.statuses},
                (value) => _set(
                  'status',
                  value.isEmpty
                      ? null
                      : FilterValue(value, filters.statuses[value]!),
                ),
              ),
            if (party != null)
              RecordPickerField(
                kind: party,
                label: party.singular,
                optional: true,
                includeInactive: true,
                value: _picked(filters.partyKey),
                onChanged: (record) => _pick(filters.partyKey, record),
              ),
            if (filters.product)
              RecordPickerField(
                kind: MasterKind.products,
                label: 'Product',
                optional: true,
                includeInactive: true,
                value: _picked('productId'),
                onChanged: (record) => _pick('productId', record),
              ),
            if (filters.material)
              MaterialPickerField(
                label: 'Material',
                optional: true,
                includeInactive: true,
                value: _picked('materialId'),
                onChanged: (record) => _pick('materialId', record),
              ),
            if (filters.employee)
              RegisterPickerField(
                kind: RegisterKind.employees,
                label: 'Employee',
                optional: true,
                includeInactive: true,
                value: _picked('employeeId'),
                onChanged: (record) => _pick('employeeId', record),
              ),
            if (filters.category)
              RegisterPickerField(
                kind: RegisterKind.expenseCategories,
                label: 'Category',
                optional: true,
                includeInactive: true,
                value: _picked('categoryId'),
                onChanged: (record) => _pick('categoryId', record),
              ),
            if (filters.amount)
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                spacing: 12,
                children: [
                  Expanded(child: _amount(_min, 'Minimum PKR')),
                  Expanded(
                    child: _amount(_max, 'Maximum PKR', error: _amountError),
                  ),
                ],
              ),
            const SizedBox(height: 8),
            FilledButton(onPressed: _apply, child: const Text('Apply')),
            TextButton(
              onPressed: () =>
                  Navigator.pop(context, widget.query.withoutFilters()),
              child: const Text('Clear filters'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _dropdown<T>(
    String label,
    T value,
    Map<T, String> options,
    ValueChanged<T> onChanged,
  ) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: DropdownButtonFormField<T>(
      initialValue: value,
      isExpanded: true,
      decoration: InputDecoration(
        labelText: label,
        border: const OutlineInputBorder(),
      ),
      items: [
        for (final MapEntry(:key, value: text) in options.entries)
          DropdownMenuItem(value: key, child: Text(text)),
      ],
      onChanged: (next) {
        if (next != null) onChanged(next);
      },
    ),
  );

  Widget _amount(
    TextEditingController controller,
    String label, {
    String? error,
  }) => TextField(
    controller: controller,
    keyboardType: const TextInputType.numberWithOptions(decimal: true),
    inputFormatters: [moneyInput],
    decoration: InputDecoration(
      labelText: label,
      errorText: error,
      errorMaxLines: 2,
      border: const OutlineInputBorder(),
    ),
  );
}
