import 'dart:async';

import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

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
import '../../registers/register_models.dart';
import '../sales_repository.dart';

class InvoiceFormScreen extends ConsumerStatefulWidget {
  const InvoiceFormScreen({super.key});

  @override
  ConsumerState<InvoiceFormScreen> createState() => _InvoiceFormScreenState();
}

class _InvoiceFormScreenState extends ConsumerState<InvoiceFormScreen> {
  final _discount = TextEditingController(text: '0');
  final _charges = TextEditingController(text: '0');
  final _received = TextEditingController(text: '0');
  final _notes = TextEditingController();

  String _date = BusinessDate.today();
  PickedRecord? _customer;
  PickedRecord? _account;
  bool _asDraft = false;
  final List<LineDraft> _lines = [LineDraft()];
  bool _busy = false;
  bool _submitted = false;

  /// Everything the form can change, including each line, in one comparable
  /// string.
  String _snapshot() => [
    _discount.text,
    _charges.text,
    _received.text,
    _notes.text,
    _date,
    _customer?.id,
    _account?.id,
    _asDraft,
    for (final line in _lines) line.snapshot,
  ].join('\u0000');

  late final String _initial;

  @override
  void initState() {
    super.initState();
    _initial = _snapshot();
  }

  bool _hasChanges() => !_submitted && _snapshot() != _initial;

  @override
  void dispose() {
    for (final controller in [_discount, _charges, _received, _notes]) {
      controller.dispose();
    }
    for (final line in _lines) {
      line.dispose();
    }
    super.dispose();
  }

  Decimal get _subtotal =>
      _lines.fold(Decimal.zero, (sum, line) => sum + line.total);

  Decimal get _total =>
      _subtotal - Money.typed(_discount.text) + Money.typed(_charges.text);

  bool get _paying => !_asDraft && Money.typed(_received.text) > Decimal.zero;

  /// Fills in the rate this customer pays: the one agreed with them, or the
  /// product's standard price. Never replaces a rate somebody typed.
  Future<void> _fillRate(LineDraft line) async {
    final product = line.product;
    if (product == null) return;
    if (line.rate.text.isNotEmpty && line.rateSource == null) return;
    line.rate.text = product.rate ?? '';
    line.rateSource = 'Standard price';
    final customer = _customer;
    if (customer == null) return;
    try {
      final agreed = await ref
          .read(salesRepositoryProvider)
          .price(customer.id, product.id);
      final current =
          mounted &&
          _customer?.id == customer.id &&
          line.product?.id == product.id &&
          line.rateSource != null;
      if (!current || agreed == null) return;
      setState(() {
        line.rate.text = Money.toRequest(agreed.rate);
        line.rateSource = 'Agreed price';
      });
    } on ApiException {
      if (!mounted || line.rateSource == null) return;
      // Say so: the standard price may not be what this customer was promised.
      setState(() => line.rateSource = 'Standard price (agreed price unknown)');
    }
  }

  String? _problem() {
    if (_customer == null) return 'Select a customer.';
    final lines = lineProblem(_lines);
    if (lines != null) return lines;
    if (Money.typed(_discount.text) > _subtotal || _total <= Decimal.zero) {
      return 'The discount cannot be more than the subtotal, and the total '
          'must be above zero.';
    }
    if (_paying && Money.typed(_received.text) > _total) {
      return 'The payment is more than the invoice total.';
    }
    if (_paying && _account == null) {
      return 'Select the account the payment went into.';
    }
    return null;
  }

  Future<void> _submit() async {
    if (_busy) return;
    final problem = _problem();
    if (problem != null) {
      showApiError(context, ApiException.local(problem));
      return;
    }

    setState(() => _busy = true);
    final outcome = await submitPosting(
      context,
      ref,
      path: '/sales/invoices',
      label:
          '${_asDraft ? 'Draft invoice' : 'Invoice'} for ${_customer!.name}, '
          '${Money.format(_total)}',
      body: {
        'customerId': _customer!.id,
        'date': _date,
        'draft': _asDraft,
        'lines': [for (final line in _lines) line.toJson()],
        'discount': moneyBody(_discount.text),
        'charges': moneyBody(_charges.text),
        'received': _paying ? moneyBody(_received.text) : '0',
        // Required exactly when a payment is included.
        if (_paying) 'accountId': _account!.id,
        'notes': _notes.text.trim(),
      },
    );
    if (!mounted) return;
    setState(() => _busy = false);
    reportPosting(
      context,
      outcome,
      _asDraft ? 'Draft saved.' : 'Invoice issued.',
    );
    switch (outcome) {
      case SubmissionSaved(:final data):
        _submitted = true;
        // Replace this form with the created invoice.
        context.pushReplacement('/invoices/${data['id']}');
      case SubmissionUnresolved():
        // Sending this form again would be a second invoice.
        _submitted = true;
        Navigator.pop(context);
      case SubmissionRejected():
        break;
    }
  }

  @override
  Widget build(BuildContext context) {
    return UnsavedChangesGuard(
      hasChanges: _hasChanges,
      child: Scaffold(
        appBar: AppBar(title: const Text('New sales invoice')),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            BusinessDateField(
              value: _date,
              enabled: !_busy,
              onChanged: (value) => setState(() => _date = value),
            ),

            RecordPickerField(
              kind: MasterKind.customers,
              label: 'Customer',
              value: _customer,
              enabled: !_busy,
              onChanged: (value) {
                setState(() => _customer = value);
                for (final line in _lines) {
                  unawaited(_fillRate(line));
                }
              },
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
                      : () => setState(() => _lines.add(LineDraft())),
                  icon: const Icon(Icons.add, size: 18),
                  label: const Text('Add line'),
                ),
              ],
            ),
            for (final (index, line) in _lines.indexed)
              LineEditor(
                key: ValueKey(line),
                line: line,
                enabled: !_busy,
                onChanged: () => setState(() {}),
                onProduct: () => unawaited(_fillRate(line)),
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
              if (_paying)
                RegisterPickerField(
                  kind: RegisterKind.accounts,
                  label: 'Paid into',
                  value: _account,
                  enabled: !_busy,
                  onChanged: (value) => setState(() => _account = value),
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
      inputFormatters: [moneyInput],
      decoration: InputDecoration(
        labelText: label,
        border: const OutlineInputBorder(),
      ),
      onChanged: (_) => setState(() {}),
    ),
  );
}
