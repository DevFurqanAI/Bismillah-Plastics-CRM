import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../api/submission.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/line_editor.dart';
import '../../common/widgets/paged_list.dart';
import '../../common/widgets/submission_ui.dart';
import '../../common/widgets/unsaved_changes.dart';
import '../../sales/sales_repository.dart';
import '../settlement.dart';
import '../transaction_models.dart';

/// Splits what is left of a payment or credit over the party's open documents.
/// The user chooses every document and amount; nothing is filled in for them.
class AllocateScreen extends ConsumerStatefulWidget {
  const AllocateScreen({super.key, required this.source});

  final Transaction source;

  @override
  ConsumerState<AllocateScreen> createState() => _AllocateScreenState();
}

class _AllocateScreenState extends ConsumerState<AllocateScreen> {
  final _amounts = <String, TextEditingController>{};
  final _items = <String, OpenItem>{};
  bool _busy = false;
  bool _submitted = false;

  Transaction get _source => widget.source;
  bool get _customer => _source.customerId != null;
  Decimal _typed(String id) => Money.typed(_amounts[id]?.text ?? '');
  Iterable<OpenItem> get _chosen =>
      _items.values.where((item) => _typed(item.record.id) > Decimal.zero);
  Decimal get _left => _chosen.fold(
    _source.available!,
    (left, item) => left - _typed(item.record.id),
  );

  @override
  void dispose() {
    for (final controller in _amounts.values) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    final over = _chosen
        .where((item) => _typed(item.record.id) > item.remaining)
        .firstOrNull;
    final problem = _chosen.isEmpty
        ? 'Enter an amount beside at least one document.'
        : over != null
        ? '${over.record.reference} has only '
              '${Money.format(over.remaining)} outstanding.'
        : _left < Decimal.zero
        ? 'The amounts add up to more than is unallocated.'
        : null;
    if (problem != null) {
      showApiError(context, ApiException.local(problem));
      return;
    }
    setState(() => _busy = true);
    final outcome = await submitPosting(
      context,
      ref,
      path: '/erp/allocations',
      body: {
        'sourceId': _source.id,
        'items': [
          for (final item in _chosen)
            {
              item.record.isInvoice ? 'invoiceId' : 'documentId':
                  item.record.id,
              'amount': Money.toRequest(_typed(item.record.id)),
            },
        ],
      },
      label: 'Allocation of ${_source.reference_} from ${_source.partyName}',
    );
    if (!mounted) return;
    setState(() => _busy = false);
    reportPosting(context, outcome, 'Payment allocated.');
    if (outcome is SubmissionRejected) return;
    _submitted = true;
    Navigator.pop(context);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final key = (
      scope: _customer ? LedgerScope.customers : LedgerScope.suppliers,
      id: (_source.customerId ?? _source.supplierId)!,
      side: OpenSide.documents,
    );
    final items = ref.watch(openItemsProvider(key));
    final controller = ref.read(openItemsProvider(key).notifier);

    return UnsavedChangesGuard(
      hasChanges: () => !_submitted && _chosen.isNotEmpty,
      child: Scaffold(
        appBar: AppBar(title: const Text('Allocate payment')),
        body: switch (items) {
          AsyncError(:final error) => ErrorState(
            error: error,
            onRetry: () => ref.invalidate(openItemsProvider(key)),
          ),
          AsyncData(:final value) => PagedListView<OpenItem>(
            state: value,
            emptyTitle: 'No open documents',
            emptyMessage:
                'The amount stays as '
                '${_customer ? 'customer credit' : 'a supplier advance'}.',
            onRefresh: controller.refresh,
            onLoadMore: controller.loadMore,
            header: Padding(
              padding: const EdgeInsets.all(16),
              child: Text(
                '${Money.format(_source.available)} from ${_source.partyName} '
                'is unallocated. Choose what it settles. This moves no money '
                'and does not change the balance.',
              ),
            ),
            itemBuilder: (context, item) {
              final id = item.record.id;
              _items[id] = item;
              return Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${item.record.label} ${item.record.reference}',
                            style: const TextStyle(fontWeight: FontWeight.w500),
                          ),
                          Text(
                            '${BusinessDate.display(item.date)}\n'
                            '${Money.formatPlain(item.remaining)} outstanding',
                            style: theme.textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 12),
                    SizedBox(
                      width: 132,
                      child: TextField(
                        key: ValueKey('allocate-$id'),
                        controller: _amounts.putIfAbsent(
                          id,
                          TextEditingController.new,
                        ),
                        enabled: !_busy,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        inputFormatters: [moneyInput],
                        decoration: InputDecoration(
                          labelText: 'Amount',
                          border: const OutlineInputBorder(),
                          isDense: true,
                          errorText: _typed(id) > item.remaining
                              ? 'Too much'
                              : null,
                        ),
                        onChanged: (_) => setState(() {}),
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
          _ => const Center(child: CircularProgressIndicator()),
        },
        bottomNavigationBar: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  _left < Decimal.zero
                      ? '${Money.format(-_left)} more than is unallocated'
                      : '${Money.format(_left)} will stay unallocated',
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 8),
                FilledButton(
                  onPressed: _busy ? null : _submit,
                  child: const Text('Allocate'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
