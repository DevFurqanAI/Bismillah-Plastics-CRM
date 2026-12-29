import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../api/submission.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/date_field.dart';
import '../../common/widgets/line_editor.dart';
import '../../common/widgets/record_picker.dart';
import '../../common/widgets/submission_ui.dart';
import '../../common/widgets/unsaved_changes.dart';
import '../../masters/master_models.dart';
import '../../materials/material_models.dart';
import '../../materials/material_widgets.dart';
import '../../registers/register_models.dart';
import '../transaction_models.dart';
import '../transaction_repository.dart';

/// One form for every transaction kind. The fields shown are driven by what
/// the API's discriminated union requires for that `kind`.
class TransactionFormScreen extends ConsumerStatefulWidget {
  const TransactionFormScreen({
    super.key,
    required this.kind,
    this.party,
    this.account,
    this.material,
  });

  final TxKind kind;

  /// Already chosen by where the form was opened from.
  final PickedRecord? party;
  final PickedRecord? account;
  final PickedRecord? material;

  @override
  ConsumerState<TransactionFormScreen> createState() =>
      _TransactionFormScreenState();
}

/// One material on a production or recycling entry.
class _Used {
  PickedRecord? record;
  final quantity = TextEditingController();

  Decimal get amount => Money.typed(quantity.text);
  bool get isEmpty => record == null && quantity.text.trim().isEmpty;
}

class _TransactionFormScreenState extends ConsumerState<TransactionFormScreen> {
  final _formKey = GlobalKey<FormState>();
  final _amount = TextEditingController();
  final _quantity = TextEditingController();
  final _notes = TextEditingController();
  final _reference = TextEditingController();
  final _discount = TextEditingController(text: '0');
  final _charges = TextEditingController(text: '0');
  final _paid = TextEditingController(text: '0');

  String _date = BusinessDate.today();
  late PickedRecord? _party = widget.party;
  PickedRecord? _product;
  late PickedRecord? _account = widget.account;

  /// Whether an opening balance correction adds or removes money.
  bool _increase = true;
  PickedRecord? _destination;
  PickedRecord? _category;
  PickedRecord? _employee;

  /// The bill a supplier payment settles. Without one, only the supplier's
  /// overall balance goes down and every bill still shows as owing.
  PickedRecord? _bill;
  bool _asDraft = false;
  late final List<SupplyDraft> _lines = [if (_kind.isBill) SupplyDraft()];

  /// The material being adjusted, damaged or counted.
  late PickedRecord? _material = widget.material;

  /// What production used, or recycling took and made, by class. The product's
  /// variant decides which of these are shown and sent, so pure and recycled
  /// dana cannot meet on one entry.
  final _used = {for (final kind in MaterialClass.values) kind: _Used()};
  bool _measured = false;

  List<MaterialClass> get _classes => switch (_kind) {
    TxKind.recycling => const [MaterialClass.scrap, MaterialClass.ownRecycled],
    TxKind.production => switch (_product?.variant) {
      ProductVariant.pure => const [
        MaterialClass.pureDana,
        MaterialClass.colour,
      ],
      ProductVariant.recycled => const [
        MaterialClass.boughtRecycled,
        MaterialClass.ownRecycled,
        MaterialClass.colour,
      ],
      null => const [],
    },
    _ => const [],
  };
  bool _busy = false;
  bool _submitted = false;
  Map<String, List<String>> _fieldErrors = const {};

  String _snapshot() => [
    _amount.text,
    _quantity.text,
    _notes.text,
    _reference.text,
    _discount.text,
    _charges.text,
    _paid.text,
    _date,
    for (final picked in [
      _party,
      _product,
      _account,
      _destination,
      _category,
      _employee,
      _bill,
      _material,
      for (final used in _used.values) used.record,
    ])
      picked?.id,
    for (final used in _used.values) used.quantity.text,
    _measured,
    _asDraft,
    _increase,
    for (final line in _lines) line.snapshot,
  ].join('\u0000');

  late final String _initial;

  @override
  void initState() {
    super.initState();
    _initial = _snapshot();
  }

  bool _hasChanges() => !_submitted && _snapshot() != _initial;

  TxKind get _kind => widget.kind;

  bool get _paying => !_asDraft && Money.typed(_paid.text) > Decimal.zero;

  Decimal get _subtotal =>
      _lines.fold(Decimal.zero, (sum, line) => sum + line.total);

  Decimal get _total =>
      _subtotal - Money.typed(_discount.text) + Money.typed(_charges.text);

  @override
  void dispose() {
    for (final controller in [
      _amount,
      _quantity,
      _notes,
      _reference,
      _discount,
      _charges,
      _paid,
      for (final used in _used.values) used.quantity,
    ]) {
      controller.dispose();
    }
    for (final line in _lines) {
      line.dispose();
    }
    super.dispose();
  }

  Map<String, dynamic> _body() => {
    'kind': _kind.wire,
    'date': _date,
    'notes': _notes.text.trim(),
    'reference': _reference.text.trim(),
    if (_kind.isBill) ...{
      'supplierId': _party!.id,
      'lines': [for (final line in _lines) line.toJson()],
      'discount': moneyBody(_discount.text),
      'charges': moneyBody(_charges.text),
      'draft': _asDraft,
      'paid': _paying ? moneyBody(_paid.text) : '0',
      // The schema requires accountId exactly when paid is above zero.
      if (_paying) 'accountId': _account!.id,
    } else if (_kind == TxKind.recycling) ...{
      'scrapId': _used[MaterialClass.scrap]!.record!.id,
      'scrapQuantity': moneyBody(_used[MaterialClass.scrap]!.quantity.text),
      'danaId': _used[MaterialClass.ownRecycled]!.record!.id,
      'danaQuantity': moneyBody(
        _used[MaterialClass.ownRecycled]!.quantity.text,
      ),
    } else if (_kind.isCorrection) ...{
      'materialId': _material!.id,
      _kind == TxKind.materialCount ? 'countedQuantity' : 'quantity': moneyBody(
        _quantity.text,
      ),
    } else if (_kind.isInventory) ...{
      'productId': _product!.id,
      'quantity': int.parse(_quantity.text),
      if (_kind == TxKind.production) ...{
        'employeeId': ?_employee?.id,
        'materials': [
          for (final kind in _classes)
            if (_used[kind]! case final used when used.record != null)
              {
                'materialId': used.record!.id,
                'quantity': moneyBody(used.quantity.text),
                'basis': (_measured ? Basis.measured : Basis.estimated).wire,
              },
        ],
      },
    } else ...{
      'amount': moneyBody(_amount.text),
      if (_kind.needsSupplier) 'supplierId': _party!.id,
      if (_kind.needsCustomer) 'customerId': _party!.id,
      if (_kind.needsAccount) 'accountId': _account!.id,
      if (_kind == TxKind.accountOpeningCorrection)
        'direction': _increase ? 'INCREASE' : 'DECREASE',
      if (_kind == TxKind.transfer) 'destinationId': _destination!.id,
      if (_kind == TxKind.expense) 'categoryId': _category!.id,
      if (_kind == TxKind.supplierPayment) 'billId': ?_bill?.id,
    },
  };

  String? _problem() {
    if ((_kind.needsSupplier || _kind.needsCustomer) && _party == null) {
      return 'Select a ${_kind.needsSupplier ? 'supplier' : 'customer'}.';
    }
    if (_kind == TxKind.recycling) return _usedProblem();
    if (_kind.isCorrection) {
      if (_material == null) return 'Select a material.';
      final quantity = Decimal.tryParse(_quantity.text);
      if (quantity == null) return 'Enter a quantity.';
      // Counting none at all is a result; correcting by none is not.
      return quantity == Decimal.zero && _kind != TxKind.materialCount
          ? 'Enter a quantity other than zero.'
          : null;
    }
    if (_kind.isInventory) {
      if (_product == null) return 'Select a product.';
      if ((int.tryParse(_quantity.text) ?? 0) == 0) {
        return 'Enter a quantity other than zero.';
      }
      return _kind == TxKind.production ? _usedProblem() : null;
    }
    if (_kind.isBill) {
      final lines = supplyProblem(_lines);
      if (lines != null) return lines;
      if (Money.typed(_discount.text) > _subtotal || _total <= Decimal.zero) {
        return 'The discount cannot be more than the subtotal, and the total '
            'must be above zero.';
      }
      if (_paying && Money.typed(_paid.text) > _total) {
        return 'The payment is more than the bill total.';
      }
      if (_paying && _account == null) {
        return 'Select the account the payment came from.';
      }
      return null;
    }
    if (Money.typed(_amount.text) <= Decimal.zero) {
      return 'Enter an amount above zero.';
    }
    if (_kind.needsAccount && _account == null) {
      return 'Select a payment account.';
    }
    if (_kind == TxKind.transfer) {
      if (_destination == null) return 'Select a destination account.';
      if (_destination!.id == _account!.id) {
        return 'Choose a different destination account.';
      }
    }
    if (_kind == TxKind.expense && _category == null) {
      return 'Select an expense category.';
    }
    return null;
  }

  String? _usedProblem() {
    if (_kind == TxKind.production && _product!.variant == null) {
      return 'Say on the product whether it is made from pure or recycled '
          'dana, then record its production.';
    }
    for (final kind in _classes) {
      final used = _used[kind]!;
      if (_kind == TxKind.production && used.isEmpty) continue;
      if (used.record == null) {
        return 'Select the material for ${kind.label.toLowerCase()}.';
      }
      if (used.amount <= Decimal.zero) {
        return 'Enter how much of ${used.record!.name}, above zero.';
      }
    }
    return _classes.any(
          (kind) =>
              MaterialClass.dana.contains(kind) && _used[kind]!.record != null,
        )
        ? null
        : 'Select the dana the cans were made from.';
  }

  String get _label {
    final what = _kind == TxKind.recycling
        ? [
            for (final kind in _classes)
              '${_used[kind]!.record!.name} '
                  '${measure(_used[kind]!.amount, _used[kind]!.record!.unit)}',
          ].join(' → ')
        : _kind.isCorrection
        ? '${_material!.name} '
              '${measure(Decimal.parse(_quantity.text), _material!.unit)}'
        : _kind.isInventory
        ? '${_quantity.text} × ${_product!.name}'
        : Money.format(_kind.isBill ? _total : Money.typed(_amount.text));
    return [
      _kind.singular,
      what,
      if (_party != null) _party!.name,
      if (_category != null) _category!.name,
    ].join(' · ');
  }

  Future<void> _submit() async {
    if (_busy || !_formKey.currentState!.validate()) return;
    final problem = _problem();
    if (problem != null) {
      showApiError(context, ApiException.local(problem));
      return;
    }

    setState(() {
      _busy = true;
      _fieldErrors = const {};
    });
    final outcome = await submitPosting(
      context,
      ref,
      path: '/erp/transactions',
      body: _body(),
      label: _label,
    );
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (outcome is SubmissionRejected) {
        _fieldErrors = outcome.failure.fieldErrors;
      }
    });
    reportPosting(context, outcome, '${_kind.singular} saved.');
    if (outcome is SubmissionRejected) return;
    // Saved, or left for later. Either way this form must not be sent again.
    _submitted = true;
    Navigator.pop(context, outcome is SubmissionSaved);
  }

  @override
  Widget build(BuildContext context) {
    return UnsavedChangesGuard(
      hasChanges: _hasChanges,
      child: Scaffold(
        appBar: AppBar(title: Text('New ${_kind.singular.toLowerCase()}')),
        body: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              BusinessDateField(
                value: _date,
                enabled: !_busy,
                errorText: _fieldErrors['date']?.first,
                onChanged: (value) => setState(() => _date = value),
              ),

              if (_kind.needsSupplier)
                RecordPickerField(
                  kind: MasterKind.suppliers,
                  label: 'Supplier',
                  value: _party,
                  enabled: !_busy,
                  onChanged: (value) => setState(() {
                    _party = value;
                    _bill = null;
                  }),
                ),
              if (_kind == TxKind.supplierPayment && _party != null)
                _billPicker(_party!.id),
              if (_kind.needsCustomer)
                RecordPickerField(
                  kind: MasterKind.customers,
                  label: 'Customer',
                  value: _party,
                  enabled: !_busy,
                  onChanged: (value) => setState(() => _party = value),
                ),

              if (_kind.isCorrection) ...[
                MaterialPickerField(
                  label: 'Material',
                  value: _material,
                  enabled: !_busy,
                  onChanged: (value) => setState(() {
                    _material = value;
                    // What was typed was in the other material's unit.
                    _quantity.clear();
                  }),
                ),
                QuantityField(
                  controller: _quantity,
                  label: switch (_kind) {
                    TxKind.materialCount => 'Quantity counted',
                    TxKind.materialAdjustment =>
                      'Quantity, negative removes stock',
                    _ => 'Quantity damaged',
                  },
                  unit: _material?.unit,
                  signed: _kind == TxKind.materialAdjustment,
                  enabled: !_busy,
                  helper: _kind == TxKind.materialCount
                      ? 'The difference from the books is worked out when it '
                            'is saved.'
                      : null,
                  onChanged: () => setState(() {}),
                ),
              ],
              if (_kind == TxKind.recycling) ..._usedFields(),
              if (_kind.isInventory && !_kind.isMaterial) ...[
                RecordPickerField(
                  kind: MasterKind.products,
                  label: 'Product',
                  value: _product,
                  enabled: !_busy,
                  onChanged: (value) => setState(() {
                    if (value?.variant != _product?.variant) _clearUsed();
                    _product = value;
                  }),
                ),
                _numberField(
                  _quantity,
                  _kind == TxKind.adjustment
                      ? 'Quantity (negative removes stock)'
                      : _kind == TxKind.production
                      ? 'Number of cans'
                      : 'Quantity',
                  allowNegative: _kind == TxKind.adjustment,
                ),
                if (_kind == TxKind.production) ..._productionFields(),
                if (_kind == TxKind.production)
                  RegisterPickerField(
                    kind: RegisterKind.employees,
                    label: 'Employee',
                    optional: true,
                    value: _employee,
                    enabled: !_busy,
                    onChanged: (value) => setState(() => _employee = value),
                  ),
              ],

              if (!_kind.isInventory && !_kind.isBill)
                _moneyField(_amount, 'Amount (PKR)', required: true),

              if (_kind == TxKind.accountOpeningCorrection)
                Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: DropdownButtonFormField<bool>(
                    initialValue: _increase,
                    isExpanded: true,
                    decoration: const InputDecoration(
                      labelText: 'Change',
                      border: OutlineInputBorder(),
                    ),
                    items: const [
                      DropdownMenuItem(
                        value: true,
                        child: Text('The opening balance was too low'),
                      ),
                      DropdownMenuItem(
                        value: false,
                        child: Text('The opening balance was too high'),
                      ),
                    ],
                    onChanged: _busy
                        ? null
                        : (value) => setState(() => _increase = value!),
                  ),
                ),
              if (_kind.needsAccount)
                _accountPicker(
                  _kind == TxKind.transfer ? 'From account' : 'Payment account',
                  _account,
                  (value) => setState(() => _account = value),
                ),
              if (_kind == TxKind.transfer)
                _accountPicker(
                  'To account',
                  _destination,
                  (value) => setState(() => _destination = value),
                ),
              if (_kind == TxKind.expense)
                RegisterPickerField(
                  kind: RegisterKind.expenseCategories,
                  label: 'Category',
                  value: _category,
                  enabled: !_busy,
                  onChanged: (value) => setState(() => _category = value),
                ),

              if (_kind.isBill) ..._billFields(),

              _field(
                _reference,
                'Reference',
                hint: 'Optional',
                errorKey: 'reference',
              ),
              _field(
                _notes,
                _kind.requiresNotes ? 'Reason' : 'Notes',
                hint: _kind.requiresNotes ? null : 'Optional',
                required: _kind.requiresNotes,
                maxLines: 2,
                errorKey: 'notes',
              ),

              const SizedBox(height: 8),
              FilledButton(
                onPressed: _busy ? null : _submit,
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 16),
                ),
                child: _busy
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(
                        _asDraft
                            ? 'Save draft'
                            : 'Post ${_kind.singular.toLowerCase()}',
                      ),
              ),
              const SizedBox(height: 12),
              Text(
                'Posted records cannot be edited. Correct them with a reversal.',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _clearUsed() {
    for (final used in _used.values) {
      used.record = null;
      used.quantity.clear();
    }
  }

  List<Widget> _usedFields() => [
    for (final kind in _classes) ...[
      MaterialPickerField(
        key: ValueKey('material-${kind.wire}'),
        label: _kind == TxKind.recycling
            ? kind == MaterialClass.scrap
                  ? 'Scrap used'
                  : 'Recycled dana made'
            : kind.label,
        classes: [kind],
        // Of the two recycled sources either is enough, and so says _problem.
        optional: _kind == TxKind.production && kind != MaterialClass.pureDana,
        value: _used[kind]!.record,
        enabled: !_busy,
        onChanged: (value) => setState(() {
          _used[kind]!.record = value;
          if (value == null) _used[kind]!.quantity.clear();
        }),
      ),
      QuantityField(
        key: ValueKey('quantity-${kind.wire}'),
        controller: _used[kind]!.quantity,
        label: _kind == TxKind.recycling
            ? 'Quantity'
            : '${_measured ? 'Measured' : 'Estimated'} quantity',
        unit: _used[kind]!.record?.unit,
        enabled: !_busy,
        onChanged: () => setState(() {}),
      ),
    ],
  ];

  List<Widget> _productionFields() => [
    Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Text(switch (_product) {
        null => 'Choose the product first. It decides which dana can be used.',
        PickedRecord(variant: null) =>
          'This product is not marked as pure or recycled. Set “Made from” '
              'on the product before recording its production.',
        PickedRecord(variant: ProductVariant.pure) =>
          'This product is made from pure dana only. Recycled dana makes a '
              'different product.',
        _ =>
          'Use bought recycled dana, your own, or both. Each comes out of '
              'its own stock. Pure dana makes a different product.',
      }, style: Theme.of(context).textTheme.bodySmall),
    ),
    if (_classes.isNotEmpty)
      SwitchListTile(
        contentPadding: const EdgeInsets.only(bottom: 16),
        value: _measured,
        title: const Text('Quantities were weighed'),
        subtitle: const Text('Leave off when they are a worker’s estimate.'),
        onChanged: _busy ? null : (value) => setState(() => _measured = value),
      ),
    ..._usedFields(),
  ];

  List<Widget> _billFields() => [
    const Divider(height: 32),
    Row(
      children: [
        const Expanded(
          child: Text(
            'Materials and services',
            style: TextStyle(fontWeight: FontWeight.w600),
          ),
        ),
      ],
    ),
    Wrap(
      spacing: 8,
      children: [
        for (final service in [false, true])
          TextButton.icon(
            onPressed: _busy
                ? null
                : () =>
                      setState(() => _lines.add(SupplyDraft(service: service))),
            icon: const Icon(Icons.add, size: 18),
            label: Text(service ? 'Add service' : 'Add material'),
          ),
      ],
    ),
    for (final (index, line) in _lines.indexed)
      SupplyEditor(
        key: ValueKey(line),
        line: line,
        enabled: !_busy,
        onChanged: () => setState(() {}),
        onRemove: () => setState(() => _lines.removeAt(index)),
      ),
    if (_lines.isEmpty)
      Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Text(
          'Add at least one material or service.',
          style: Theme.of(context).textTheme.bodySmall,
        ),
      ),
    _moneyField(_discount, 'Discount (PKR)'),
    _moneyField(_charges, 'Additional charges (PKR)'),
    _TotalPreview(subtotal: _subtotal, total: _total),
    const SizedBox(height: 8),
    SwitchListTile(
      contentPadding: EdgeInsets.zero,
      value: _asDraft,
      title: const Text('Save as draft'),
      subtitle: const Text(
        'A draft does not change stock or balances until it is received.',
      ),
      onChanged: _busy ? null : (value) => setState(() => _asDraft = value),
    ),
    if (!_asDraft) ...[
      _moneyField(_paid, 'Paid now (PKR)'),
      if (_paying)
        _accountPicker(
          'Paid from account',
          _account,
          (value) => setState(() => _account = value),
        ),
    ],
    const Divider(height: 32),
  ];

  Widget _accountPicker(
    String label,
    PickedRecord? value,
    ValueChanged<PickedRecord?> onChanged,
  ) => RegisterPickerField(
    kind: RegisterKind.accounts,
    label: label,
    value: value,
    enabled: !_busy,
    onChanged: onChanged,
  );

  Widget _billPicker(String supplierId) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      PickerField(
        label: 'Bill being paid',
        noun: 'unpaid bill',
        optional: true,
        value: _bill,
        enabled: !_busy,
        load: (ref, search, page) async {
          final bills = await ref
              .read(transactionRepositoryProvider)
              .openBills(supplierId, search, page);
          return bills.map(
            (bill) => PickedRecord(
              bill.id,
              bill.reference_,
              detail:
                  '${BusinessDate.display(bill.date)} · ${Money.format(bill.outstanding)} owing',
              rate: Money.toRequest(bill.outstanding!),
            ),
          );
        },
        onChanged: (value) => setState(() {
          _bill = value;
          if (value != null && _amount.text.isEmpty) _amount.text = value.rate!;
        }),
      ),
      if (_bill == null)
        Padding(
          padding: const EdgeInsets.only(bottom: 16),
          child: Text(
            'Without a bill this only lowers the supplier’s balance. Their '
            'bills will still show as unpaid.',
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ),
    ],
  );

  Widget _field(
    TextEditingController controller,
    String label, {
    bool required = false,
    String? hint,
    int maxLines = 1,
    String? errorKey,
    TextInputType? keyboardType,
    List<TextInputFormatter>? formatters,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: TextFormField(
      controller: controller,
      enabled: !_busy,
      maxLines: maxLines,
      keyboardType: keyboardType,
      inputFormatters: formatters,
      decoration: InputDecoration(
        labelText: required ? '$label *' : label,
        hintText: hint,
        border: const OutlineInputBorder(),
        errorText: errorKey == null ? null : _fieldErrors[errorKey]?.first,
      ),
      onChanged: (_) => setState(() {}),
      validator: required
          ? (value) =>
                (value == null || value.trim().isEmpty) ? 'Required.' : null
          : null,
    ),
  );

  Widget _moneyField(
    TextEditingController controller,
    String label, {
    bool required = false,
  }) => _field(
    controller,
    label,
    required: required,
    errorKey: controller == _amount ? 'amount' : null,
    keyboardType: const TextInputType.numberWithOptions(decimal: true),
    formatters: [moneyInput],
  );

  Widget _numberField(
    TextEditingController controller,
    String label, {
    bool allowNegative = false,
  }) => _field(
    controller,
    label,
    required: true,
    errorKey: 'quantity',
    keyboardType: TextInputType.numberWithOptions(signed: allowNegative),
    formatters: [
      FilteringTextInputFormatter.allow(
        allowNegative ? RegExp(r'^-?\d{0,7}') : RegExp(r'^\d{0,7}'),
      ),
    ],
  );
}

/// Live total preview. The server recomputes authoritatively on post; this is
/// only so the user can sanity-check before saving.
class _TotalPreview extends StatelessWidget {
  const _TotalPreview({required this.subtotal, required this.total});

  final Decimal subtotal;
  final Decimal total;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    margin: const EdgeInsets.only(bottom: 8),
    decoration: BoxDecoration(
      color: Theme.of(context).colorScheme.surfaceContainerHighest,
      borderRadius: BorderRadius.circular(8),
    ),
    child: Column(
      children: [_row('Subtotal', subtotal), _row('Total', total, bold: true)],
    ),
  );

  Widget _row(String label, Decimal amount, {bool bold = false}) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 2),
    child: Row(
      children: [
        Expanded(child: Text(label)),
        Text(
          Money.formatPlain(amount),
          style: TextStyle(fontWeight: bold ? FontWeight.w700 : null),
        ),
      ],
    ),
  );
}
