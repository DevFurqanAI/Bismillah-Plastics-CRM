import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../api/submission.dart';
import '../../common/money.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/submission_ui.dart';
import '../../common/widgets/unsaved_changes.dart';
import '../master_models.dart';
import '../master_repository.dart';

/// Create or edit a master record. [existing] null means create.
class MasterFormScreen extends ConsumerStatefulWidget {
  const MasterFormScreen({
    super.key,
    required this.kind,
    this.existing,
    this.like,
  });

  final MasterKind kind;
  final MasterRecord? existing;

  /// For a new product, the one this is the other variant of. The shared
  /// details are carried over; prices, cost and stock are its own.
  final Product? like;

  @override
  ConsumerState<MasterFormScreen> createState() => _MasterFormScreenState();
}

class _MasterFormScreenState extends ConsumerState<MasterFormScreen> {
  final _formKey = GlobalKey<FormState>();
  late final Map<String, TextEditingController> _fields;
  bool _busy = false;
  bool _submitted = false;
  Map<String, List<String>> _fieldErrors = const {};

  /// What the form held when it opened. Taken in [initState]: a lazy field would
  /// be read for the first time on the way out, after the edits.
  late final String _initial;
  ProductVariant? _variant;

  String _snapshot() => [
    _variant?.wire,
    for (final controller in _fields.values) controller.text,
  ].join('\u0000');

  bool _hasChanges() => !_submitted && _snapshot() != _initial;

  bool get _isEdit => widget.existing != null;
  bool get _isProduct => widget.kind == MasterKind.products;

  @override
  void initState() {
    super.initState();
    final existing = widget.existing;
    final product = existing is Product ? existing : null;
    final party = existing is Party ? existing : null;
    final like = widget.like;
    _variant = product?.variant ?? like?.variant?.other;

    _fields = {
      'name': TextEditingController(text: (existing ?? like)?.name ?? ''),
      'notes': TextEditingController(text: (existing ?? like)?.notes ?? ''),
      if (_isProduct) ...{
        'size': TextEditingController(text: (product ?? like)?.size ?? ''),
        'sellingPrice': TextEditingController(
          text: product == null ? '' : Money.toRequest(product.sellingPrice),
        ),
        'costPrice': TextEditingController(
          text: product?.costPrice == null
              ? ''
              : Money.toRequest(product!.costPrice!),
        ),
        'lowStockThreshold': TextEditingController(
          text: product?.lowStockThreshold?.toString() ?? '',
        ),
      } else ...{
        'contactName': TextEditingController(text: party?.contactName ?? ''),
        'phone': TextEditingController(text: party?.phone ?? ''),
        'email': TextEditingController(text: party?.email ?? ''),
        'address': TextEditingController(text: party?.address ?? ''),
        'city': TextEditingController(text: party?.city ?? ''),
      },
    };
    _initial = _snapshot();
  }

  @override
  void dispose() {
    for (final controller in _fields.values) {
      controller.dispose();
    }
    super.dispose();
  }

  String _text(String key) => _fields[key]?.text.trim() ?? '';

  Map<String, dynamic> _body() {
    final body = <String, dynamic>{
      'name': _text('name'),
      'notes': _text('notes'),
    };

    if (_isProduct) {
      body.addAll({
        'size': _text('size'),
        'variant': _variant?.wire,
        // The API wants a plain decimal string; empty means zero.
        'sellingPrice': _text('sellingPrice').isEmpty
            ? '0'
            : _text('sellingPrice'),
        // Null, not zero: "no cost recorded" is what suppresses profit figures.
        'costPrice': _text('costPrice').isEmpty ? null : _text('costPrice'),
        'lowStockThreshold': _text('lowStockThreshold').isEmpty
            ? null
            : int.tryParse(_text('lowStockThreshold')),
      });
    } else {
      body.addAll({
        'contactName': _text('contactName'),
        'phone': _text('phone'),
        'email': _text('email'),
        'address': _text('address'),
        'city': _text('city'),
      });
    }

    if (_isEdit) body['revision'] = widget.existing!.revision;
    return body;
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _fieldErrors = const {};
    });

    try {
      if (_isEdit) {
        await ref
            .read(masterRepositoryProvider)
            .update(widget.kind, widget.existing!.id, _body());
      } else {
        // Under a request key, like a posting: if the answer is lost, trying
        // again finds the first record instead of making a second.
        final outcome = await submitPosting(
          context,
          ref,
          path: '/${widget.kind.path}',
          body: _body(),
          label: 'New ${widget.kind.singular.toLowerCase()} ${_text('name')}',
        );
        if (!mounted) return;
        if (outcome is SubmissionRejected) throw outcome.failure;
        if (outcome is SubmissionUnresolved) {
          // Sending this form again would be a second record.
          _submitted = true;
          reportPosting(context, outcome, '');
          Navigator.pop(context, true);
          return;
        }
      }
      ref.read(masterListProvider(widget.kind).notifier).refresh();
      if (!mounted) return;
      showSuccess(
        context,
        '${widget.kind.singular} ${_isEdit ? 'updated' : 'created'}.',
      );
      _submitted = true;
      Navigator.pop(context, true);
    } on ApiException catch (failure) {
      if (!mounted) return;
      setState(() => _fieldErrors = failure.fieldErrors);
      // A stale revision means someone else edited it; the message says so.
      showApiError(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final kind = widget.kind;

    return UnsavedChangesGuard(
      hasChanges: _hasChanges,
      child: Scaffold(
        appBar: AppBar(
          title: Text(
            _isEdit
                ? 'Edit ${kind.singular.toLowerCase()}'
                : 'New ${kind.singular.toLowerCase()}',
          ),
        ),
        body: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              _field(
                'name',
                'Name',
                required: true,
                textCapitalization: TextCapitalization.words,
              ),
              if (_isProduct) ...[
                _field('size', 'Size or capacity', hint: 'Optional, e.g. 5L'),
                Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: DropdownButtonFormField<ProductVariant?>(
                    initialValue: _variant,
                    isExpanded: true,
                    decoration: InputDecoration(
                      labelText: 'Made from',
                      helperText:
                          'Needed before production. Pure and recycled cans '
                          'are separate products.',
                      helperMaxLines: 3,
                      border: const OutlineInputBorder(),
                      errorText: _fieldErrors['variant']?.first,
                    ),
                    items: [
                      const DropdownMenuItem(child: Text('Not set')),
                      for (final option in ProductVariant.values)
                        DropdownMenuItem(
                          value: option,
                          child: Text(option.label),
                        ),
                    ],
                    onChanged: _busy
                        ? null
                        : (value) => setState(() => _variant = value),
                  ),
                ),
                _moneyField('sellingPrice', 'Selling price (PKR)'),
                _moneyField(
                  'costPrice',
                  'Cost price (PKR)',
                  helper:
                      'Leave blank if unknown. Profit and stock value stay '
                      'unavailable without it.',
                ),
                _field(
                  'lowStockThreshold',
                  'Low stock alert at',
                  keyboardType: TextInputType.number,
                  formatters: [FilteringTextInputFormatter.digitsOnly],
                  hint: 'Optional',
                ),
              ] else ...[
                _field('contactName', 'Contact person', hint: 'Optional'),
                _field(
                  'phone',
                  'Phone',
                  keyboardType: TextInputType.phone,
                  hint: 'Optional',
                ),
                _field(
                  'email',
                  'Email',
                  keyboardType: TextInputType.emailAddress,
                  hint: 'Optional',
                ),
                _field('city', 'City', hint: 'Optional'),
                _field('address', 'Address', maxLines: 2, hint: 'Optional'),
              ],
              _field('notes', 'Notes', maxLines: 3, hint: 'Optional'),
              const SizedBox(height: 24),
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
                        _isEdit
                            ? 'Save changes'
                            : 'Create ${kind.singular.toLowerCase()}',
                      ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _field(
    String key,
    String label, {
    bool required = false,
    String? hint,
    String? helper,
    int maxLines = 1,
    TextInputType? keyboardType,
    List<TextInputFormatter>? formatters,
    TextCapitalization textCapitalization = TextCapitalization.none,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: TextFormField(
        controller: _fields[key],
        enabled: !_busy,
        maxLines: maxLines,
        keyboardType: keyboardType,
        inputFormatters: formatters,
        textCapitalization: textCapitalization,
        decoration: InputDecoration(
          labelText: required ? '$label *' : label,
          hintText: hint,
          helperText: helper,
          helperMaxLines: 3,
          border: const OutlineInputBorder(),
          errorText: _fieldErrors[key]?.first,
        ),
        validator: required
            ? (value) =>
                  (value == null || value.trim().isEmpty) ? 'Required.' : null
            : null,
      ),
    );
  }

  /// Money input: digits with at most two decimals, matching the server's
  /// accepted pattern so the request is never rejected on format.
  Widget _moneyField(String key, String label, {String? helper}) => _field(
    key,
    label,
    helper: helper,
    keyboardType: const TextInputType.numberWithOptions(decimal: true),
    formatters: [
      FilteringTextInputFormatter.allow(RegExp(r'^\d{0,12}(\.\d{0,2})?')),
    ],
  );
}
