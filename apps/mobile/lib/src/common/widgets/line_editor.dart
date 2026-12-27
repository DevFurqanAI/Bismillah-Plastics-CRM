import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../masters/master_models.dart';
import '../money.dart';
import 'record_picker.dart';

/// What the API accepts for an amount: up to twelve digits and two decimals.
final moneyInput = FilteringTextInputFormatter.allow(
  RegExp(r'^\d{0,12}(\.\d{0,2})?'),
);

/// Turns a typed amount into the API's form: "007." becomes "7".
String moneyBody(String text) => '${Money.typed(text)}';

/// A product line being edited, before it is sent.
class LineDraft {
  PickedRecord? product;
  final quantity = TextEditingController();
  final rate = TextEditingController();

  /// Where the rate came from, shown beneath it. Null once it is typed over.
  String? rateSource;

  int get units => int.tryParse(quantity.text) ?? 0;
  Decimal get total => Money.typed(rate.text) * Decimal.fromInt(units);

  bool get isComplete =>
      product != null && units > 0 && Money.typed(rate.text) > Decimal.zero;

  Map<String, dynamic> toJson() => {
    'productId': product!.id,
    'quantity': units,
    'rate': moneyBody(rate.text),
  };

  String get snapshot => '${product?.id}/${quantity.text}/${rate.text}';

  void dispose() {
    quantity.dispose();
    rate.dispose();
  }
}

/// Why these lines cannot be saved yet, or null.
String? lineProblem(List<LineDraft> lines) {
  if (lines.isEmpty) return 'Add at least one product line.';
  if (lines.any((line) => !line.isComplete)) {
    return 'Every line needs a product, quantity and rate.';
  }
  if (lines.map((line) => line.product!.id).toSet().length != lines.length) {
    return 'Each product can appear only once. Combine the duplicate lines.';
  }
  return null;
}

class LineEditor extends StatelessWidget {
  const LineEditor({
    super.key,
    required this.line,
    required this.enabled,
    required this.onChanged,
    required this.onRemove,
    this.onProduct,
  });

  final LineDraft line;
  final bool enabled;
  final VoidCallback onChanged;
  final VoidCallback onRemove;

  /// Called after a product is chosen, to look its price up.
  final VoidCallback? onProduct;

  @override
  Widget build(BuildContext context) => Card(
    margin: const EdgeInsets.only(bottom: 12),
    child: Padding(
      padding: const EdgeInsets.all(12),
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
                    onProduct?.call();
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
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: TextFormField(
                  controller: line.quantity,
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
                  onChanged: (_) => onChanged(),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: TextFormField(
                  controller: line.rate,
                  enabled: enabled,
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  inputFormatters: [moneyInput],
                  decoration: InputDecoration(
                    labelText: 'Rate per unit',
                    helperText: line.rateSource,
                    border: const OutlineInputBorder(),
                    isDense: true,
                  ),
                  onChanged: (_) {
                    line.rateSource = null;
                    onChanged();
                  },
                ),
              ),
            ],
          ),
        ],
      ),
    ),
  );
}
