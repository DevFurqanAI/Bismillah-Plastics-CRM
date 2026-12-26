import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../api/api_exception.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/unsaved_changes.dart';
import '../../common/widgets/record_picker.dart';
import '../../masters/master_models.dart';
import '../../registers/register_models.dart';
import '../../registers/register_repository.dart';
import '../transaction_models.dart';
import '../transaction_repository.dart';

/// One form for every transaction kind. The fields shown are driven by what
/// the API's discriminated union requires for that `kind`.
class TransactionFormScreen extends ConsumerStatefulWidget {
  const TransactionFormScreen({super.key, required this.kind});

  final TxKind kind;

  @override
  ConsumerState<TransactionFormScreen> createState() =>
      _TransactionFormScreenState();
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

  /// Generated once per save attempt. Every retry of *this* attempt reuses it
  /// so a lost response cannot double-post; a new attempt gets a new key.
  String _requestId = const Uuid().v4();

  String _date = BusinessDate.today();
  PickedRecord? _party;
  PickedRecord? _product;
  String? _accountId;
  String? _destinationId;
  String? _categoryId;
  String? _employeeId;
  bool _asDraft = false;
  final List<_LineDraft> _lines = [];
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
    _party?.id,
    _product?.id,
    _accountId,
    _destinationId,
    _categoryId,
    _employeeId,
    _asDraft,
    for (final line in _lines)
      '${line.product?.id}/${line.quantity}/${line.rate}',
  ].join('');

  late final String _initial = _snapshot();

  bool _hasChanges() => !_submitted && _snapshot() != _initial;

  TxKind get _kind => widget.kind;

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
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  Map<String, dynamic> _body() {
    final body = <String, dynamic>{
      'kind': _kind.wire,
      'requestId': _requestId,
      'date': _date,
      'notes': _notes.text.trim(),
      'reference': _reference.text.trim(),
    };

    if (_kind.isBill) {
      final paid = _paid.text.trim().isEmpty ? '0' : _paid.text.trim();
      final hasPayment = Money.parse(paid) > Money.parse('0');
      body.addAll({
        'supplierId': _party?.id,
        'lines': [
          for (final line in _lines)
            {
              'productId': line.product!.id,
              'quantity': int.tryParse(line.quantity) ?? 0,
              'rate': line.rate,
            },
        ],
        'discount': _discount.text.trim().isEmpty ? '0' : _discount.text.trim(),
        'charges': _charges.text.trim().isEmpty ? '0' : _charges.text.trim(),
        'draft': _asDraft,
        'paid': _asDraft ? '0' : paid,
        // The schema requires accountId exactly when paid is above zero.
        if (!_asDraft && hasPayment) 'accountId': _accountId,
      });
      return body;
    }

    if (_kind.isInventory) {
      body['productId'] = _product?.id;
      final quantity = int.tryParse(_quantity.text.trim()) ?? 0;
      body['quantity'] = quantity;
      if (_kind == TxKind.production && _employeeId != null) {
        body['employeeId'] = _employeeId;
      }
      return body;
    }

    body['amount'] = _amount.text.trim().isEmpty ? '0' : _amount.text.trim();
    if (_kind.needsSupplier) body['supplierId'] = _party?.id;
    if (_kind.needsCustomer) body['customerId'] = _party?.id;
    if (_kind.needsAccount) body['accountId'] = _accountId;
    if (_kind == TxKind.transfer) body['destinationId'] = _destinationId;
    if (_kind == TxKind.expense) body['categoryId'] = _categoryId;
    return body;
  }

  String? _validateSelections() {
    if ((_kind.needsSupplier || _kind.needsCustomer) && _party == null) {
      return 'Select a ${_kind.needsSupplier ? 'supplier' : 'customer'}.';
    }
    if (_kind.isInventory && _product == null) return 'Select a product.';
    if (_kind.needsAccount && _accountId == null) {
      return 'Select a payment account.';
    }
    if (_kind == TxKind.transfer) {
      if (_destinationId == null) return 'Select a destination account.';
      if (_destinationId == _accountId) {
        return 'Choose a different destination account.';
      }
    }
    if (_kind == TxKind.expense && _categoryId == null) {
      return 'Select an expense category.';
    }
    if (_kind.isBill) {
      if (_lines.isEmpty) return 'Add at least one product line.';
      if (_lines.any((line) => !line.isComplete)) {
        return 'Every line needs a product, quantity and rate.';
      }
      final paid = Money.parse(_paid.text.trim().isEmpty ? '0' : _paid.text);
      if (!_asDraft && paid > Money.parse('0') && _accountId == null) {
        return 'Select the account the payment came from.';
      }
    }
    return null;
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    final problem = _validateSelections();
    if (problem != null) {
      showApiError(context, _LocalProblem(problem));
      return;
    }

    setState(() {
      _busy = true;
      _fieldErrors = const {};
    });

    try {
      await ref.read(transactionRepositoryProvider).create(_body());
      ref.read(txListProvider(_kind).notifier).refresh();
      if (!mounted) return;
      _submitted = true;
      showSuccess(context, '${_kind.singular} saved.');
      Navigator.pop(context, true);
    } on ApiException catch (failure) {
      if (!mounted) return;
      setState(() => _fieldErrors = failure.fieldErrors);
      showApiError(context, failure);
      // A rejected request never posted, so the next attempt is a new one.
      // Reusing the key would replay the rejection rather than retry cleanly.
      if (!failure.isNetworkFailure) {
        _requestId = const Uuid().v4();
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pickDate() async {
    final parts = _date.split('-').map(int.tryParse).toList();
    final picked = await showDatePicker(
      context: context,
      initialDate: parts.length == 3 && !parts.contains(null)
          ? DateTime(parts[0]!, parts[1]!, parts[2]!)
          : DateTime.now(),
      firstDate: DateTime(2000),
      lastDate: DateTime.now(),
    );
    if (picked != null) {
      setState(
        () => _date =
            '${picked.year.toString().padLeft(4, '0')}-'
            '${picked.month.toString().padLeft(2, '0')}-'
            '${picked.day.toString().padLeft(2, '0')}',
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final accounts = ref.watch(activeAccountsProvider);

    return UnsavedChangesGuard(
      hasChanges: _hasChanges,
      child: Scaffold(
        appBar: AppBar(title: Text('New ${_kind.singular.toLowerCase()}')),
        body: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              _dateField(),

              if (_kind.needsSupplier)
                RecordPickerField(
                  kind: MasterKind.suppliers,
                  label: 'Supplier',
                  value: _party,
                  enabled: !_busy,
                  onChanged: (value) => setState(() => _party = value),
                ),
              if (_kind.needsCustomer)
                RecordPickerField(
                  kind: MasterKind.customers,
                  label: 'Customer',
                  value: _party,
                  enabled: !_busy,
                  onChanged: (value) => setState(() => _party = value),
                ),

              if (_kind.isInventory) ...[
                RecordPickerField(
                  kind: MasterKind.products,
                  label: 'Product',
                  value: _product,
                  enabled: !_busy,
                  onChanged: (value) => setState(() => _product = value),
                ),
                _numberField(
                  _quantity,
                  _kind == TxKind.adjustment
                      ? 'Quantity (negative removes stock)'
                      : 'Quantity',
                  allowNegative: _kind == TxKind.adjustment,
                ),
                if (_kind == TxKind.production) _employeePicker(),
              ],

              if (!_kind.isInventory && !_kind.isBill)
                _moneyField(_amount, 'Amount (PKR)', required: true),

              if (_kind.needsAccount)
                _accountPicker(
                  accounts,
                  _kind == TxKind.transfer ? 'From account' : 'Payment account',
                  _accountId,
                  (value) => setState(() => _accountId = value),
                ),
              if (_kind == TxKind.transfer)
                _accountPicker(
                  accounts,
                  'To account',
                  _destinationId,
                  (value) => setState(() => _destinationId = value),
                ),
              if (_kind == TxKind.expense) _categoryPicker(),

              if (_kind.isBill) ..._billFields(accounts),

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

  List<Widget> _billFields(AsyncValue<List<PaymentAccount>> accounts) => [
    const Divider(height: 32),
    Row(
      children: [
        const Expanded(
          child: Text(
            'Products',
            style: TextStyle(fontWeight: FontWeight.w600),
          ),
        ),
        TextButton.icon(
          onPressed: _busy
              ? null
              : () => setState(() => _lines.add(_LineDraft())),
          icon: const Icon(Icons.add, size: 18),
          label: const Text('Add line'),
        ),
      ],
    ),
    for (final (index, line) in _lines.indexed)
      _LineEditor(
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
          'Add at least one product line.',
          style: Theme.of(context).textTheme.bodySmall,
        ),
      ),
    _moneyField(_discount, 'Discount (PKR)'),
    _moneyField(_charges, 'Additional charges (PKR)'),
    _TotalPreview(
      lines: _lines,
      discount: _discount.text,
      charges: _charges.text,
    ),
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
      if (Money.parse(_paid.text.isEmpty ? '0' : _paid.text) > Money.parse('0'))
        _accountPicker(
          accounts,
          'Paid from account',
          _accountId,
          (value) => setState(() => _accountId = value),
        ),
    ],
    const Divider(height: 32),
  ];

  Widget _dateField() => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: InkWell(
      onTap: _busy ? null : _pickDate,
      child: InputDecorator(
        decoration: InputDecoration(
          labelText: 'Date *',
          border: const OutlineInputBorder(),
          errorText: _fieldErrors['date']?.first,
          suffixIcon: const Icon(Icons.calendar_today_outlined, size: 18),
        ),
        child: Text(BusinessDate.display(_date)),
      ),
    ),
  );

  Widget _accountPicker(
    AsyncValue<List<PaymentAccount>> accounts,
    String label,
    String? value,
    ValueChanged<String?> onChanged,
  ) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: switch (accounts) {
      AsyncData(value: final list) when list.isEmpty => const _Hint(
        'No active accounts. Create a cash or bank account first.',
      ),
      AsyncData(value: final list) => DropdownButtonFormField<String>(
        initialValue: value,
        isExpanded: true,
        decoration: InputDecoration(
          labelText: '$label *',
          border: const OutlineInputBorder(),
        ),
        items: [
          for (final account in list)
            DropdownMenuItem(
              value: account.id,
              child: Text(
                '${account.name} (${account.isBank ? 'Bank' : 'Cash'})',
                overflow: TextOverflow.ellipsis,
              ),
            ),
        ],
        onChanged: _busy ? null : onChanged,
      ),
      AsyncError() => const _Hint('Could not load accounts.'),
      _ => const LinearProgressIndicator(),
    },
  );

  Widget _categoryPicker() {
    final categories = ref.watch(activeCategoriesProvider);
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: switch (categories) {
        AsyncData(value: final list) when list.isEmpty => const _Hint(
          'No active expense categories. Create one first.',
        ),
        AsyncData(value: final list) => DropdownButtonFormField<String>(
          initialValue: _categoryId,
          isExpanded: true,
          decoration: const InputDecoration(
            labelText: 'Category *',
            border: OutlineInputBorder(),
          ),
          items: [
            for (final category in list)
              DropdownMenuItem(value: category.id, child: Text(category.name)),
          ],
          onChanged: _busy
              ? null
              : (value) => setState(() => _categoryId = value),
        ),
        AsyncError() => const _Hint('Could not load categories.'),
        _ => const LinearProgressIndicator(),
      },
    );
  }

  Widget _employeePicker() {
    final employees = ref.watch(activeEmployeesProvider);
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: switch (employees) {
        AsyncData(value: final list) when list.isEmpty =>
          const SizedBox.shrink(),
        AsyncData(value: final list) => DropdownButtonFormField<String>(
          initialValue: _employeeId,
          isExpanded: true,
          decoration: const InputDecoration(
            labelText: 'Employee (optional)',
            border: OutlineInputBorder(),
          ),
          items: [
            const DropdownMenuItem(value: null, child: Text('None')),
            for (final employee in list)
              DropdownMenuItem(value: employee.id, child: Text(employee.name)),
          ],
          onChanged: _busy
              ? null
              : (value) => setState(() => _employeeId = value),
        ),
        _ => const SizedBox.shrink(),
      },
    );
  }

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
    formatters: [
      FilteringTextInputFormatter.allow(RegExp(r'^\d{0,12}(\.\d{0,2})?')),
    ],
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

/// A line being edited, before it is sent.
class _LineDraft {
  PickedRecord? product;
  String quantity = '';
  String rate = '';

  bool get isComplete =>
      product != null &&
      (int.tryParse(quantity) ?? 0) > 0 &&
      Money.parse(rate) > Money.parse('0');
}

class _LineEditor extends StatelessWidget {
  const _LineEditor({
    super.key,
    required this.line,
    required this.enabled,
    required this.onChanged,
    required this.onRemove,
  });

  final _LineDraft line;
  final bool enabled;
  final VoidCallback onChanged;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
        child: Column(
          children: [
            Row(
              children: [
                Expanded(
                  child: RecordPickerField(
                    kind: MasterKind.products,
                    label: 'Product',
                    value: line.product,
                    enabled: enabled,
                    onChanged: (value) {
                      line.product = value;
                      onChanged();
                    },
                  ),
                ),
                IconButton(
                  onPressed: enabled ? onRemove : null,
                  icon: const Icon(Icons.delete_outline),
                  tooltip: 'Remove line',
                ),
              ],
            ),
            Row(
              children: [
                Expanded(
                  child: TextFormField(
                    initialValue: line.quantity,
                    enabled: enabled,
                    keyboardType: TextInputType.number,
                    inputFormatters: [
                      FilteringTextInputFormatter.allow(RegExp(r'^\d{0,7}')),
                    ],
                    decoration: const InputDecoration(
                      labelText: 'Quantity',
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                    onChanged: (value) {
                      line.quantity = value;
                      onChanged();
                    },
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextFormField(
                    initialValue: line.rate,
                    enabled: enabled,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    inputFormatters: [
                      FilteringTextInputFormatter.allow(
                        RegExp(r'^\d{0,12}(\.\d{0,2})?'),
                      ),
                    ],
                    decoration: const InputDecoration(
                      labelText: 'Rate',
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                    onChanged: (value) {
                      line.rate = value;
                      onChanged();
                    },
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
          ],
        ),
      ),
    );
  }
}

/// Live total preview. The server recomputes authoritatively on post; this is
/// only so the user can sanity-check before saving.
class _TotalPreview extends StatelessWidget {
  const _TotalPreview({
    required this.lines,
    required this.discount,
    required this.charges,
  });

  final List<_LineDraft> lines;
  final String discount;
  final String charges;

  @override
  Widget build(BuildContext context) {
    var subtotal = Money.parse('0');
    for (final line in lines) {
      final quantity = int.tryParse(line.quantity) ?? 0;
      subtotal += Money.parse(line.rate) * Money.parse('$quantity');
    }
    final total =
        subtotal -
        Money.parse(discount.isEmpty ? '0' : discount) +
        Money.parse(charges.isEmpty ? '0' : charges);

    return Container(
      padding: const EdgeInsets.all(12),
      margin: const EdgeInsets.only(bottom: 8),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Column(
        children: [
          _row(context, 'Subtotal', subtotal),
          _row(context, 'Total', total, bold: true),
        ],
      ),
    );
  }

  Widget _row(
    BuildContext context,
    String label,
    dynamic amount, {
    bool bold = false,
  }) => Padding(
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

class _Hint extends StatelessWidget {
  const _Hint(this.message);

  final String message;

  @override
  Widget build(BuildContext context) => Text(
    message,
    style: Theme.of(context).textTheme.bodySmall
        ?.copyWith(color: Theme.of(context).colorScheme.error),
  );
}

/// A client-side validation problem, surfaced through the same snackbar path
/// as a server error.
class _LocalProblem implements ApiException {
  _LocalProblem(this.message);

  @override
  final String message;
  @override
  int get statusCode => 0;
  @override
  String get code => 'INCOMPLETE_FORM';
  @override
  String? get requestId => null;
  @override
  Map<String, List<String>> get fieldErrors => const {};
  @override
  bool get isUnauthorized => false;
  @override
  bool get isConflict => false;
  @override
  bool get isValidation => true;
  @override
  bool get isTransient => false;
  @override
  bool get isNetworkFailure => false;
}
