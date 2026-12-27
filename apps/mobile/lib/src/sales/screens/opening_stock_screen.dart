import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../api/submission.dart';
import '../../common/business_date.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/date_field.dart';
import '../../common/widgets/record_picker.dart';
import '../../common/widgets/submission_ui.dart';
import '../../common/widgets/unsaved_changes.dart';
import '../../masters/master_models.dart';

/// Records what was on the shelf when a product was first tracked. The server
/// accepts it once per product; later differences are stock adjustments.
class OpeningStockScreen extends ConsumerStatefulWidget {
  const OpeningStockScreen({super.key});

  @override
  ConsumerState<OpeningStockScreen> createState() => _OpeningStockScreenState();
}

class _OpeningStockScreenState extends ConsumerState<OpeningStockScreen> {
  final _quantity = TextEditingController();
  final _notes = TextEditingController();
  PickedRecord? _product;
  String _date = BusinessDate.today();
  bool _busy = false;
  bool _submitted = false;

  @override
  void dispose() {
    _quantity.dispose();
    _notes.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final units = int.tryParse(_quantity.text) ?? 0;
    if (_product == null || units < 1) {
      showApiError(
        context,
        ApiException.local('Select a product and enter the quantity counted.'),
      );
      return;
    }
    setState(() => _busy = true);
    final outcome = await submitPosting(
      context,
      ref,
      path: '/finished-stock/opening',
      body: {
        'productId': _product!.id,
        'quantity': units,
        'date': _date,
        'notes': _notes.text.trim(),
      },
      label: 'Opening stock · $units × ${_product!.name}',
    );
    if (!mounted) return;
    setState(() => _busy = false);
    reportPosting(context, outcome, 'Opening stock recorded.');
    if (outcome is SubmissionRejected) return;
    _submitted = true;
    Navigator.pop(context);
  }

  @override
  Widget build(BuildContext context) => UnsavedChangesGuard(
    hasChanges: () =>
        !_submitted &&
        (_product != null ||
            _quantity.text.isNotEmpty ||
            _notes.text.isNotEmpty),
    child: Scaffold(
      appBar: AppBar(title: const Text('Record opening stock')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          RecordPickerField(
            kind: MasterKind.products,
            label: 'Product',
            value: _product,
            enabled: !_busy,
            onChanged: (value) => setState(() => _product = value),
          ),
          BusinessDateField(
            value: _date,
            enabled: !_busy,
            onChanged: (value) => setState(() => _date = value),
          ),
          TextField(
            controller: _quantity,
            enabled: !_busy,
            keyboardType: TextInputType.number,
            inputFormatters: [
              FilteringTextInputFormatter.allow(RegExp(r'^\d{0,7}')),
            ],
            decoration: const InputDecoration(
              labelText: 'Units counted *',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _notes,
            enabled: !_busy,
            maxLength: 500,
            decoration: const InputDecoration(
              labelText: 'Notes (optional)',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _busy ? null : _submit,
            style: FilledButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: 16),
            ),
            child: Text(_busy ? 'Saving…' : 'Record stock'),
          ),
        ],
      ),
    ),
  );
}
