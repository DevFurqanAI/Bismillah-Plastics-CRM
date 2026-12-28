import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../auth/auth_controller.dart';
import '../../common/money.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/line_editor.dart';
import '../../common/widgets/paged_list.dart';
import '../../common/widgets/record_picker.dart';
import '../../masters/master_models.dart';
import '../sales_models.dart';
import '../sales_repository.dart';

/// Rates agreed with one customer. Everything else is sold to them at the
/// product's standard price.
class CustomerPricesScreen extends ConsumerWidget {
  const CustomerPricesScreen({super.key, required this.customerId});

  final String customerId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final prices = ref.watch(priceListProvider(customerId));
    final controller = ref.read(priceListProvider(customerId).notifier);
    final canWrite = ref.watch(permissionsProvider).contains('sales.write');

    Future<void> edit([CustomerPrice? existing]) async {
      final saved = await showDialog<bool>(
        context: context,
        builder: (_) =>
            _PriceDialog(customerId: customerId, existing: existing),
      );
      if (saved ?? false) await controller.refresh();
    }

    return Scaffold(
      appBar: AppBar(title: const Text('Customer prices')),
      floatingActionButton: canWrite
          ? FloatingActionButton.extended(
              onPressed: edit,
              icon: const Icon(Icons.add),
              label: const Text('Agree a price'),
            )
          : null,
      body: switch (prices) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: controller.refresh,
        ),
        AsyncData(:final value) => PagedListView<CustomerPrice>(
          state: value,
          emptyTitle: 'No agreed prices',
          emptyMessage:
              'This customer pays each product’s standard price until a rate '
              'is set here.',
          onRefresh: controller.refresh,
          onLoadMore: controller.loadMore,
          itemBuilder: (context, price) => ListTile(
            title: Text(price.productName),
            subtitle: price.about.isEmpty ? null : Text(price.about),
            trailing: Text(
              Money.format(price.rate),
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            onTap: canWrite ? () => edit(price) : null,
          ),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _PriceDialog extends ConsumerStatefulWidget {
  const _PriceDialog({required this.customerId, this.existing});

  final String customerId;
  final CustomerPrice? existing;

  @override
  ConsumerState<_PriceDialog> createState() => _PriceDialogState();
}

class _PriceDialogState extends ConsumerState<_PriceDialog> {
  late final _rate = TextEditingController(
    text: widget.existing == null ? '' : Money.toRequest(widget.existing!.rate),
  );
  late PickedRecord? _product = widget.existing == null
      ? null
      : PickedRecord(widget.existing!.productId, widget.existing!.productName);
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _rate.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final sales = ref.read(salesRepositoryProvider);
    try {
      // The product may already have a price that is not on the loaded page.
      final revision =
          widget.existing?.revision ??
          (await sales.price(widget.customerId, _product!.id))?.revision ??
          0;
      await sales.savePrice(
        customerId: widget.customerId,
        productId: _product!.id,
        rate: moneyBody(_rate.text),
        expectedRevision: revision,
      );
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (failure) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = failure.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(widget.existing == null ? 'Agree a price' : 'Change price'),
    scrollable: true,
    content: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        RecordPickerField(
          kind: MasterKind.products,
          label: 'Product',
          value: _product,
          enabled: !_busy && widget.existing == null,
          onChanged: (value) => setState(() => _product = value),
        ),
        TextField(
          controller: _rate,
          enabled: !_busy,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [moneyInput],
          decoration: InputDecoration(
            labelText: 'Price per unit (PKR) *',
            helperText: _product?.rate == null
                ? null
                : 'Standard price ${_product!.rate}',
            errorText: _error,
            errorMaxLines: 3,
            border: const OutlineInputBorder(),
          ),
          onChanged: (_) => setState(() {}),
        ),
      ],
    ),
    actions: [
      TextButton(
        onPressed: _busy ? null : () => Navigator.pop(context),
        child: const Text('Cancel'),
      ),
      FilledButton(
        onPressed:
            _busy || _product == null || Money.typed(_rate.text) <= Decimal.zero
            ? null
            : _save,
        child: const Text('Save price'),
      ),
    ],
  );
}
