import 'dart:async';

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
import '../../materials/material_models.dart';
import '../../registers/register_models.dart';
import '../settlement.dart';

/// Takes back part of an invoice, or sends back part of a purchase bill. The
/// server prices the return, so what is shown is what will be posted.
class ReturnScreen extends ConsumerStatefulWidget {
  const ReturnScreen({
    super.key,
    required this.purchase,
    required this.path,
    required this.reference,
    required this.lines,
  });

  final bool purchase;

  /// The document's API path; the return is posted beneath it.
  final String path;
  final String reference;
  final List<ReturnableLine> lines;

  @override
  ConsumerState<ReturnScreen> createState() => _ReturnScreenState();
}

class _ReturnScreenState extends ConsumerState<ReturnScreen> {
  late final _count = {
    for (final line in widget.lines) line.id: TextEditingController(),
  };
  late final _damaged = {
    for (final line in widget.lines) line.id: TextEditingController(),
  };
  final _refund = TextEditingController();
  final _notes = TextEditingController();
  String _date = BusinessDate.today();
  PickedRecord? _account;
  bool _busy = false;
  bool _submitted = false;
  Timer? _wait;
  ReturnQuote? _quote;
  Object? _quoteError;

  /// Stamps each quote, so a slow reply never prices newer quantities.
  int _asked = 0;

  Decimal _number(TextEditingController? field) =>
      Money.typed(field?.text ?? '');
  Map<String, Decimal> get _wanted => {
    for (final line in widget.lines)
      if (_number(_count[line.id]) > Decimal.zero)
        line.id: _number(_count[line.id]),
  };
  Decimal get _excess => _quote?.excess ?? Decimal.zero;
  Decimal get _refunding =>
      _excess > Decimal.zero ? Money.typed(_refund.text) : Decimal.zero;

  @override
  void dispose() {
    _wait?.cancel();
    for (final field in [
      ..._count.values,
      ..._damaged.values,
      _refund,
      _notes,
    ]) {
      field.dispose();
    }
    super.dispose();
  }

  void _reprice() {
    _wait?.cancel();
    final mine = ++_asked;
    setState(() {
      _quote = null;
      _quoteError = null;
    });
    final wanted = _wanted;
    if (wanted.isEmpty ||
        widget.lines.any(
          (line) => (wanted[line.id] ?? Decimal.zero) > line.left,
        )) {
      return;
    }
    _wait = Timer(const Duration(milliseconds: 300), () async {
      ReturnQuote? quote;
      Object? failure;
      try {
        quote = await ref.read(settlementRepositoryProvider).quote(
          widget.path,
          {
            for (final line in widget.lines)
              if (wanted[line.id] case final quantity?)
                line.id: line.send(quantity),
          },
        );
      } on Object catch (error) {
        failure = error;
      }
      if (!mounted || mine != _asked) return;
      setState(() {
        _quote = quote;
        _quoteError = failure;
      });
    });
  }

  String? _problem() {
    final wanted = _wanted;
    if (wanted.isEmpty) return 'Enter a quantity beside at least one item.';
    for (final line in widget.lines) {
      if ((wanted[line.id] ?? Decimal.zero) > line.left) {
        return 'Only ${measure(line.left, line.unit)} of ${line.name} can still be returned.';
      }
      if (_number(_damaged[line.id]) > (wanted[line.id] ?? Decimal.zero)) {
        return 'More of ${line.name} is marked damaged than returned.';
      }
    }
    if (_notes.text.trim().isEmpty) return 'Enter a reason.';
    if (_refunding > _excess) {
      return 'At most ${Money.format(_excess)} of this return can be refunded.';
    }
    if (_refunding > Decimal.zero && _account == null) {
      return 'Select the account for the refund.';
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
      path: '${widget.path}/returns',
      body: {
        'date': _date,
        'notes': _notes.text.trim(),
        'refund': Money.toRequest(_refunding),
        if (_refunding > Decimal.zero) 'accountId': _account!.id,
        'lines': [
          for (final line in widget.lines)
            if (_wanted[line.id] case final quantity?)
              {
                'lineId': line.id,
                'quantity': line.send(quantity),
                if (!widget.purchase)
                  'damagedQuantity': line.send(_number(_damaged[line.id])),
              },
        ],
      },
      label: 'Return against ${widget.reference}',
    );
    if (!mounted) return;
    setState(() => _busy = false);
    reportPosting(context, outcome, 'Return posted.');
    if (outcome is SubmissionRejected) return;
    _submitted = true;
    Navigator.pop(context);
  }

  Widget _numberField(
    String key,
    String label,
    TextEditingController controller,
    VoidCallback changed, {
    MaterialUnit? unit,
    String? error,
  }) => TextField(
    key: ValueKey(key),
    controller: controller,
    enabled: !_busy,
    keyboardType: TextInputType.numberWithOptions(decimal: unit != null),
    inputFormatters: [
      unit?.input ?? FilteringTextInputFormatter.allow(RegExp(r'^\d{0,7}')),
    ],
    decoration: InputDecoration(
      labelText: label,
      border: const OutlineInputBorder(),
      isDense: true,
      errorText: error,
    ),
    onChanged: (_) => changed(),
  );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final quote = _quote;
    return UnsavedChangesGuard(
      hasChanges: () =>
          !_submitted && (_wanted.isNotEmpty || _notes.text.isNotEmpty),
      child: Scaffold(
        appBar: AppBar(title: Text('Return against ${widget.reference}')),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            BusinessDateField(
              value: _date,
              enabled: !_busy,
              onChanged: (value) => setState(() => _date = value),
            ),
            for (final line in widget.lines)
              Padding(
                padding: const EdgeInsets.only(bottom: 16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      line.name,
                      style: const TextStyle(fontWeight: FontWeight.w500),
                    ),
                    Text(
                      '${measure(line.left, line.unit)} can be returned · '
                      '${Money.formatPlain(line.rate)} '
                      '${line.unit == null ? 'each' : 'per ${line.unit!.one}'}',
                      style: theme.textTheme.bodySmall,
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: _numberField(
                            'return-${line.id}',
                            line.unit == null
                                ? 'Return'
                                : 'Return (${line.unit!.label})',
                            _count[line.id]!,
                            _reprice,
                            unit: line.unit,
                            error: _number(_count[line.id]) > line.left
                                ? 'Too many'
                                : null,
                          ),
                        ),
                        if (!widget.purchase) ...[
                          const SizedBox(width: 12),
                          Expanded(
                            child: _numberField(
                              'damaged-${line.id}',
                              'Of these, damaged',
                              _damaged[line.id]!,
                              () => setState(() {}),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
            if (!widget.purchase)
              Padding(
                padding: const EdgeInsets.only(bottom: 16),
                child: Text(
                  'Damaged units do not go back into stock. Their cost is '
                  'recorded as an inventory loss.',
                  style: theme.textTheme.bodySmall,
                ),
              ),
            if (_quoteError != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 16),
                child: Text(
                  'The value could not be worked out. It will be checked again '
                  'when you post.',
                  style: TextStyle(color: theme.colorScheme.error),
                ),
              ),
            if (quote != null) ...[
              Card(
                margin: const EdgeInsets.only(bottom: 16),
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    children: [
                      _row('Return value', quote.amount),
                      _row('Taken off the outstanding balance', quote.applied),
                      _row(
                        widget.purchase
                            ? 'Supplier advance, or refunded'
                            : 'Customer credit, or refunded',
                        quote.excess,
                      ),
                    ],
                  ),
                ),
              ),
              if (_excess > Decimal.zero)
                Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: TextField(
                    key: const ValueKey('refund'),
                    controller: _refund,
                    enabled: !_busy,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    inputFormatters: [moneyInput],
                    decoration: InputDecoration(
                      labelText: 'Refund now (PKR)',
                      helperText:
                          'Up to ${Money.formatPlain(_excess)}. Leave empty to '
                          'keep it as credit.',
                      border: const OutlineInputBorder(),
                    ),
                    onChanged: (_) => setState(() {}),
                  ),
                ),
              if (_refunding > Decimal.zero)
                RegisterPickerField(
                  kind: RegisterKind.accounts,
                  label: widget.purchase
                      ? 'Received into account'
                      : 'Refunded from account',
                  value: _account,
                  enabled: !_busy,
                  onChanged: (value) => setState(() => _account = value),
                ),
            ],
            TextField(
              key: const ValueKey('reason'),
              controller: _notes,
              enabled: !_busy,
              maxLength: 500,
              decoration: const InputDecoration(
                labelText: 'Reason *',
                border: OutlineInputBorder(),
              ),
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: 8),
            FilledButton(
              onPressed: _busy ? null : _submit,
              style: FilledButton.styleFrom(
                padding: const EdgeInsets.symmetric(vertical: 16),
              ),
              child: const Text('Post return'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _row(String label, Decimal amount) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 3),
    child: Row(
      children: [
        Expanded(child: Text(label)),
        Text(
          Money.formatPlain(amount),
          style: const TextStyle(fontWeight: FontWeight.w600),
        ),
      ],
    ),
  );
}
