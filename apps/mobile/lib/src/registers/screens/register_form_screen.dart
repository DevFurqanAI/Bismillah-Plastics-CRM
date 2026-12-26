import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/unsaved_changes.dart';
import '../register_models.dart';
import '../register_repository.dart';

class RegisterFormScreen extends ConsumerStatefulWidget {
  const RegisterFormScreen({super.key, required this.kind, this.existing});

  final RegisterKind kind;
  final RegisterRecord? existing;

  @override
  ConsumerState<RegisterFormScreen> createState() => _RegisterFormScreenState();
}

class _RegisterFormScreenState extends ConsumerState<RegisterFormScreen> {
  final _formKey = GlobalKey<FormState>();
  late final Map<String, TextEditingController> _fields;
  late bool _isActive;
  late String _accountKind;
  late String _openingDate;
  bool _busy = false;
  bool _submitted = false;
  Map<String, List<String>> _fieldErrors = const {};
  late final String _initial = _snapshot();

  /// Everything the form can change, in one comparable string.
  String _snapshot() => [
    ..._fields.values.map((controller) => controller.text),
    _isActive,
    _accountKind,
    _openingDate,
  ].join('');

  bool _hasChanges() => !_submitted && _snapshot() != _initial;

  bool get _isEdit => widget.existing != null;
  RegisterKind get _kind => widget.kind;

  @override
  void initState() {
    super.initState();
    final existing = widget.existing;
    final account = existing is PaymentAccount ? existing : null;
    final employee = existing is Employee ? existing : null;

    _isActive = existing?.isActive ?? true;
    _accountKind = account?.kind ?? 'CASH';
    _openingDate = account?.openingDate ?? BusinessDate.today();

    _fields = {
      'name': TextEditingController(text: existing?.name ?? ''),
      if (_kind == RegisterKind.accounts) ...{
        'details': TextEditingController(text: account?.details ?? ''),
        'openingBalance': TextEditingController(
          text: account == null ? '0' : Money.toRequest(account.openingBalance),
        ),
      },
      if (_kind == RegisterKind.employees) ...{
        'phone': TextEditingController(text: employee?.phone ?? ''),
        'address': TextEditingController(text: employee?.address ?? ''),
        'designation': TextEditingController(text: employee?.designation ?? ''),
        'employmentType': TextEditingController(
          text: employee?.employmentType ?? '',
        ),
        'notes': TextEditingController(text: employee?.notes ?? ''),
      },
    };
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
      'isActive': _isActive,
    };

    switch (_kind) {
      case RegisterKind.accounts:
        body['details'] = _text('details');
        // Kind, opening balance and opening date are fixed once created, so
        // they are only sent on create.
        if (!_isEdit) {
          body['kind'] = _accountKind;
          body['openingDate'] = _openingDate;
          body['openingBalance'] = _text('openingBalance').isEmpty
              ? '0'
              : _text('openingBalance');
        }
      case RegisterKind.employees:
        body.addAll({
          'phone': _text('phone'),
          'address': _text('address'),
          'joiningDate': _openingDate,
          'designation': _text('designation'),
          'employmentType': _text('employmentType'),
          'notes': _text('notes'),
        });
      case RegisterKind.expenseCategories:
        break;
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
      final repository = ref.read(registerRepositoryProvider);
      if (_isEdit) {
        await repository.update(_kind, widget.existing!.id, _body());
      } else {
        await repository.create(_kind, _body());
      }
      // Pickers elsewhere read these lists, so refresh them too.
      ref.invalidate(activeAccountsProvider);
      ref.invalidate(activeCategoriesProvider);
      ref.invalidate(activeEmployeesProvider);
      if (!mounted) return;
      _submitted = true;
      showSuccess(
        context,
        '${_kind.singular} ${_isEdit ? 'updated' : 'created'}.',
      );
      Navigator.pop(context, true);
    } on ApiException catch (failure) {
      if (!mounted) return;
      setState(() => _fieldErrors = failure.fieldErrors);
      showApiError(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pickDate() async {
    final parts = _openingDate.split('-').map(int.tryParse).toList();
    final initial = parts.length == 3 && !parts.contains(null)
        ? DateTime(parts[0]!, parts[1]!, parts[2]!)
        : DateTime.now();

    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(2000),
      // The server rejects a business date in the future.
      lastDate: DateTime.now(),
    );
    if (picked != null) {
      setState(() {
        _openingDate =
            '${picked.year.toString().padLeft(4, '0')}-'
            '${picked.month.toString().padLeft(2, '0')}-'
            '${picked.day.toString().padLeft(2, '0')}';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final isAccount = _kind == RegisterKind.accounts;
    final isEmployee = _kind == RegisterKind.employees;

    return UnsavedChangesGuard(
      hasChanges: _hasChanges,
      child: Scaffold(
        appBar: AppBar(
          title: Text(
            '${_isEdit ? 'Edit' : 'New'} ${_kind.singular.toLowerCase()}',
          ),
        ),
        body: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              _field('name', 'Name', required: true),

              if (isAccount) ...[
                if (!_isEdit) ...[
                  SegmentedButton<String>(
                    segments: const [
                      ButtonSegment(
                        value: 'CASH',
                        label: Text('Cash'),
                        icon: Icon(Icons.payments_outlined),
                      ),
                      ButtonSegment(
                        value: 'BANK',
                        label: Text('Bank'),
                        icon: Icon(Icons.account_balance_outlined),
                      ),
                    ],
                    selected: {_accountKind},
                    onSelectionChanged: (value) =>
                        setState(() => _accountKind = value.first),
                  ),
                  const SizedBox(height: 16),
                  _dateField('Opening date'),
                  _moneyField('openingBalance', 'Opening balance (PKR)'),
                  const _Advisory(
                    'The account type, opening balance and opening date cannot '
                    'be changed after it is created. Later movements come from '
                    'postings.',
                  ),
                  const SizedBox(height: 16),
                ],
                _field(
                  'details',
                  'Bank or reference details',
                  hint: 'Optional',
                ),
              ],

              if (isEmployee) ...[
                _dateField('Joining date'),
                _field('designation', 'Designation', hint: 'Optional'),
                _field('employmentType', 'Employment type', hint: 'Optional'),
                _field(
                  'phone',
                  'Phone',
                  keyboardType: TextInputType.phone,
                  hint: 'Optional',
                ),
                _field('address', 'Address', maxLines: 2, hint: 'Optional'),
                _field('notes', 'Notes', maxLines: 2, hint: 'Optional'),
              ],

              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _isActive,
                title: const Text('Active'),
                subtitle: Text(
                  _isActive
                      ? 'Selectable in new documents'
                      : 'Hidden from new documents; history is kept',
                ),
                onChanged: _busy
                    ? null
                    : (value) => setState(() => _isActive = value),
              ),

              const SizedBox(height: 16),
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
                    : Text(_isEdit ? 'Save changes' : 'Create'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _dateField(String label) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: InkWell(
      onTap: _busy ? null : _pickDate,
      child: InputDecorator(
        decoration: InputDecoration(
          labelText: label,
          border: const OutlineInputBorder(),
          suffixIcon: const Icon(Icons.calendar_today_outlined, size: 18),
        ),
        child: Text(BusinessDate.display(_openingDate)),
      ),
    ),
  );

  Widget _field(
    String key,
    String label, {
    bool required = false,
    String? hint,
    int maxLines = 1,
    TextInputType? keyboardType,
    List<TextInputFormatter>? formatters,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: TextFormField(
      controller: _fields[key],
      enabled: !_busy,
      maxLines: maxLines,
      keyboardType: keyboardType,
      inputFormatters: formatters,
      decoration: InputDecoration(
        labelText: required ? '$label *' : label,
        hintText: hint,
        border: const OutlineInputBorder(),
        errorText: _fieldErrors[key]?.first,
      ),
      validator: required
          ? (value) =>
                (value == null || value.trim().isEmpty) ? 'Required.' : null
          : null,
    ),
  );

  Widget _moneyField(String key, String label) => _field(
    key,
    label,
    keyboardType: const TextInputType.numberWithOptions(decimal: true),
    formatters: [
      FilteringTextInputFormatter.allow(RegExp(r'^\d{0,12}(\.\d{0,2})?')),
    ],
  );
}

class _Advisory extends StatelessWidget {
  const _Advisory(this.message);

  final String message;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.info_outline, size: 18, color: scheme.onSurfaceVariant),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              message,
              style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
            ),
          ),
        ],
      ),
    );
  }
}
