import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:uuid/uuid.dart';

import '../../api/api_exception.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/unsaved_changes.dart';
import '../../common/widgets/record_picker.dart';
import '../../masters/master_models.dart';
import '../../registers/register_repository.dart';
import '../sales_repository.dart';

class InvoiceFormScreen extends ConsumerStatefulWidget {
  const InvoiceFormScreen({super.key});

  @override
  ConsumerState<InvoiceFormScreen> createState() => _InvoiceFormScreenState();
}

class _InvoiceFormScreenState extends ConsumerState<InvoiceFormScreen> {
  final _formKey = GlobalKey<FormState>();
  final _discount = TextEditingController(text: '0');
  final _charges = TextEditingController(text: '0');
  final _received = TextEditingController(text: '0');
  final _notes = TextEditingController();

  /// Held for the lifetime of this save attempt so a retry replays rather
  /// than creating a second invoice.
  String _requestId = const Uuid().v4();

  String _date = BusinessDate.today();
  PickedRecord? _customer;
  String? _accountId;
  bool _asDraft = false;
  final List<_Line> _lines = [];
  bool _busy = false;
  bool _submitted = false;

  /// Everything the form can change, including each line, in one comparable
  /// string. Lines start empty, so a freshly opened form matches its snapshot.
  String _snapshot() => [
    _discount.text,
    _charges.text,
    _received.text,
    _notes.text,
    _date,
    _customer?.id,
    _accountId,
    _asDraft,
    for (final line in _lines)
      '${line.product?.id}/${line.quantity}/${line.rate}',
  ].join('');

  late final String _initial = _snapshot();

  bool _hasChanges() => !_submitted && _snapshot() != _initial;

  @override
  void dispose() {
    for (final controller in [_discount, _charges, _received, _notes]) {
      controller.dispose();
    }
    super.dispose();
  }

  Decimal get _subtotal {
    var total = Decimal.zero;
    for (final line in _lines) {
      final quantity = int.tryParse(line.quantity) ?? 0;
      total += Money.parse(line.rate) * Decimal.fromInt(quantity);
    }
    return total;
  }

  Decimal get _total =>
      _subtotal -
      Money.parse(_discount.text.isEmpty ? '0' : _discount.text) +
      Money.parse(_charges.text.isEmpty ? '0' : _charges.text);

  String? _problem() {
    if (_customer == null) return 'Select a customer.';
    if (_lines.isEmpty) return 'Add at least one product line.';
    if (_lines.any((line) => !line.isComplete)) {
      return 'Every line needs a product, quantity and rate.';
    }
    if (_lines.map((line) => line.product!.id).toSet().length !=
        _lines.length) {
      // The server rejects a repeated product on one invoice.
      return 'Each product can appear only once. Combine the duplicate lines.';
    }
    if (_total <= Decimal.zero) {
      return 'The total must be more than zero. Check the discount.';
    }
    final received = Money.parse(_received.text.isEmpty ? '0' : _received.text);
    if (_asDraft && received > Decimal.zero) {
      return 'A draft cannot carry a payment. Issue it instead.';
    }
    if (received > _total) return 'The payment is more than the invoice total.';
    if (received > Decimal.zero && _accountId == null) {
      return 'Select the account the payment went into.';
    }
    return null;
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    final problem = _problem();
    if (problem != null) {
      showApiError(context, _FormProblem(problem));
      return;
    }

    setState(() => _busy = true);
    final received = _asDraft
        ? '0'
        : (_received.text.trim().isEmpty ? '0' : _received.text.trim());
    final paying = Money.parse(received) > Decimal.zero;

    try {
      final invoice = await ref.read(salesRepositoryProvider).createInvoice({
        'requestId': _requestId,
        'customerId': _customer!.id,
        'date': _date,
        'draft': _asDraft,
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
        'received': received,
        // Required exactly when a payment is included.
        if (paying) 'accountId': _accountId,
        'notes': _notes.text.trim(),
      });

      ref.read(invoiceListProvider.notifier).refresh();
      ref.invalidate(activeAccountsProvider);
      if (!mounted) return;
      _submitted = true;
      showSuccess(context, _asDraft ? 'Draft saved.' : 'Invoice issued.');
      // Replace this form with the created invoice.
      context.pushReplacement('/invoices/${invoice.id}');
    } on ApiException catch (failure) {
      if (!mounted) return;
      showApiError(context, failure);
      // A rejected request never posted; a fresh attempt needs a fresh key.
      if (!failure.isNetworkFailure) _requestId = const Uuid().v4();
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
    final paying =
        !_asDraft &&
        Money.parse(_received.text.isEmpty ? '0' : _received.text) >
            Decimal.zero;

    return UnsavedChangesGuard(
      hasChanges: _hasChanges,
      child: Scaffold(
        appBar: AppBar(title: const Text('New sales invoice')),
        body: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              InkWell(
                onTap: _busy ? null : _pickDate,
                child: InputDecorator(
                  decoration: const InputDecoration(
                    labelText: 'Date *',
                    border: OutlineInputBorder(),
                    suffixIcon: Icon(Icons.calendar_today_outlined, size: 18),
                  ),
                  child: Text(BusinessDate.display(_date)),
                ),
              ),
              const SizedBox(height: 16),

              RecordPickerField(
                kind: MasterKind.customers,
                label: 'Customer',
                value: _customer,
                enabled: !_busy,
                onChanged: (value) => setState(() => _customer = value),
              ),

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
                        : () => setState(() => _lines.add(_Line())),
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

              _money(_discount, 'Discount (PKR)'),
              _money(_charges, 'Additional charges (PKR)'),

              Container(
                padding: const EdgeInsets.all(12),
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(
                  color: Theme.of(context).colorScheme.surfaceContainerHighest,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Column(
                  children: [
                    _summaryRow('Subtotal', _subtotal),
                    _summaryRow('Total', _total, bold: true),
                  ],
                ),
              ),

              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _asDraft,
                title: const Text('Save as draft'),
                subtitle: const Text(
                  'A draft reserves nothing: stock and balances are untouched '
                  'until it is issued.',
                ),
                onChanged: _busy
                    ? null
                    : (value) => setState(() => _asDraft = value),
              ),

              if (!_asDraft) ...[
                _money(_received, 'Paid now (PKR)'),
                if (paying)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: switch (accounts) {
                      AsyncData(value: final list) when list.isEmpty => Text(
                        'No active accounts. Create one before taking payment.',
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                      AsyncData(value: final list) =>
                        DropdownButtonFormField<String>(
                          initialValue: _accountId,
                          isExpanded: true,
                          decoration: const InputDecoration(
                            labelText: 'Paid into *',
                            border: OutlineInputBorder(),
                          ),
                          items: [
                            for (final account in list)
                              DropdownMenuItem(
                                value: account.id,
                                child: Text(
                                  account.name,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                          ],
                          onChanged: _busy
                              ? null
                              : (value) => setState(() => _accountId = value),
                        ),
                      _ => const LinearProgressIndicator(),
                    },
                  ),
              ],

              TextFormField(
                controller: _notes,
                enabled: !_busy,
                maxLines: 2,
                decoration: const InputDecoration(
                  labelText: 'Notes',
                  hintText: 'Optional',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 20),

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
                    : Text(_asDraft ? 'Save draft' : 'Issue invoice'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _summaryRow(String label, Decimal amount, {bool bold = false}) =>
      Padding(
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

  Widget _money(TextEditingController controller, String label) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: TextFormField(
      controller: controller,
      enabled: !_busy,
      keyboardType: const TextInputType.numberWithOptions(decimal: true),
      inputFormatters: [
        FilteringTextInputFormatter.allow(RegExp(r'^\d{0,12}(\.\d{0,2})?')),
      ],
      decoration: InputDecoration(
        labelText: label,
        border: const OutlineInputBorder(),
      ),
      onChanged: (_) => setState(() {}),
    ),
  );
}

class _Line {
  PickedRecord? product;
  String quantity = '';
  String rate = '';

  bool get isComplete =>
      product != null &&
      (int.tryParse(quantity) ?? 0) > 0 &&
      Money.parse(rate) > Decimal.zero;
}

class _LineEditor extends StatelessWidget {
  const _LineEditor({
    super.key,
    required this.line,
    required this.enabled,
    required this.onChanged,
    required this.onRemove,
  });

  final _Line line;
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

/// Client-side validation surfaced through the same path as a server error.
class _FormProblem implements ApiException {
  _FormProblem(this.message);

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
