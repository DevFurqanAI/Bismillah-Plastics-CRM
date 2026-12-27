import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';

import '../../registers/register_models.dart';
import '../business_date.dart';
import '../money.dart';
import 'date_field.dart';
import 'line_editor.dart';
import 'record_picker.dart';

/// Asks when and why something is being reversed. Null when backed out of.
Future<({String date, String notes})?> askReversal(
  BuildContext context, {
  required String title,
  required String message,
}) => showDialog(
  context: context,
  builder: (_) => _ReversalDialog(title: title, message: message),
);

class _ReversalDialog extends StatefulWidget {
  const _ReversalDialog({required this.title, required this.message});

  final String title;
  final String message;

  @override
  State<_ReversalDialog> createState() => _ReversalDialogState();
}

class _ReversalDialogState extends State<_ReversalDialog> {
  final _reason = TextEditingController();
  String _date = BusinessDate.today();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(widget.title),
    scrollable: true,
    content: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(widget.message),
        const SizedBox(height: 16),
        BusinessDateField(
          value: _date,
          onChanged: (value) => setState(() => _date = value),
        ),
        TextField(
          controller: _reason,
          autofocus: true,
          maxLength: 500,
          decoration: const InputDecoration(
            labelText: 'Reason *',
            border: OutlineInputBorder(),
          ),
          onChanged: (_) => setState(() {}),
        ),
      ],
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('Back'),
      ),
      FilledButton(
        onPressed: _reason.text.trim().isEmpty
            ? null
            : () => Navigator.pop(context, (
                date: _date,
                notes: _reason.text.trim(),
              )),
        child: const Text('Confirm'),
      ),
    ],
  );
}

/// What was collected by [askPayment].
class PaymentEntry {
  const PaymentEntry(this.amount, this.accountId, this.date, this.reference);

  final String amount;
  final String? accountId;
  final String date;
  final String reference;
}

/// Asks for an amount and the account it moves through. Null when backed out.
///
/// With [required] the amount must be above zero and is dated and referenced;
/// without it, zero means nothing is being paid now.
Future<PaymentEntry?> askPayment(
  BuildContext context, {
  required String title,
  required String message,
  required Decimal maximum,
  required String confirmLabel,
  bool required = false,
}) => showDialog(
  context: context,
  builder: (_) => _PaymentDialog(
    title: title,
    message: message,
    maximum: maximum,
    confirmLabel: confirmLabel,
    required: required,
  ),
);

class _PaymentDialog extends StatefulWidget {
  const _PaymentDialog({
    required this.title,
    required this.message,
    required this.maximum,
    required this.confirmLabel,
    required this.required,
  });

  final String title;
  final String message;
  final Decimal maximum;
  final String confirmLabel;
  final bool required;

  @override
  State<_PaymentDialog> createState() => _PaymentDialogState();
}

class _PaymentDialogState extends State<_PaymentDialog> {
  late final _amount = TextEditingController(
    text: widget.required ? Money.toRequest(widget.maximum) : '0',
  );
  final _reference = TextEditingController();
  String _date = BusinessDate.today();
  PickedRecord? _account;

  @override
  void dispose() {
    _amount.dispose();
    _reference.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final entered = Money.typed(_amount.text);
    final paying = entered > Decimal.zero;
    // The server refuses this too; catching it here saves the round trip.
    final tooMuch = entered > widget.maximum;
    final ready = !tooMuch && (paying ? _account != null : !widget.required);

    return AlertDialog(
      title: Text(widget.title),
      scrollable: true,
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(widget.message),
          const SizedBox(height: 16),
          TextField(
            controller: _amount,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [moneyInput],
            decoration: InputDecoration(
              labelText: 'Amount (PKR)',
              border: const OutlineInputBorder(),
              helperText: 'Maximum ${Money.formatPlain(widget.maximum)}',
              errorText: tooMuch ? 'More than the maximum.' : null,
            ),
            onChanged: (_) => setState(() {}),
          ),
          const SizedBox(height: 16),
          if (paying)
            RegisterPickerField(
              kind: RegisterKind.accounts,
              label: 'Account',
              value: _account,
              onChanged: (value) => setState(() => _account = value),
            ),
          if (widget.required) ...[
            BusinessDateField(
              value: _date,
              onChanged: (value) => setState(() => _date = value),
            ),
            TextField(
              controller: _reference,
              maxLength: 100,
              decoration: const InputDecoration(
                labelText: 'Reference (optional)',
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: ready
              ? () => Navigator.pop(
                  context,
                  PaymentEntry(
                    moneyBody(_amount.text),
                    paying ? _account!.id : null,
                    _date,
                    _reference.text.trim(),
                  ),
                )
              : null,
          child: Text(widget.confirmLabel),
        ),
      ],
    );
  }
}
