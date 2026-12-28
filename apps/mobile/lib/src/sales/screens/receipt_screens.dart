import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../api/api_exception.dart';
import '../../auth/auth_controller.dart';
import '../../common/business_date.dart';
import '../../common/document.dart';
import '../../common/money.dart';
import '../../common/record_documents.dart';
import '../../common/screens/not_found_screen.dart';
import '../../common/share_file.dart';
import '../../common/widgets/app_shell.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/paged_list.dart';
import '../../common/widgets/posting_dialogs.dart';
import '../../common/widgets/submission_ui.dart';
import '../sales_models.dart';
import '../sales_repository.dart';

/// Every payment taken against an invoice.
class ReceiptListScreen extends ConsumerWidget {
  const ReceiptListScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listing = ref.watch(receiptListProvider);
    final query = ref.watch(receiptQueryProvider);
    final controller = ref.read(receiptListProvider.notifier);

    return AppShell(
      title: 'Invoice receipts',
      body: switch (listing) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: controller.refresh,
        ),
        AsyncData(:final value) => PagedListView<Receipt>(
          state: value,
          header: ListFilterBar(
            query: query,
            total: value.total,
            searchHint: 'Search customer, reference or number…',
            showStatusFilter: false,
            filters: receiptFilters,
            onChanged: ref.read(receiptQueryProvider.notifier).update,
          ),
          filtered: query.search.isNotEmpty || query.filterCount > 0,
          emptyTitle: 'No payments yet',
          emptyMessage: 'Record a payment from the invoice it settles.',
          onRefresh: controller.refresh,
          onLoadMore: controller.loadMore,
          itemBuilder: (context, receipt) => ListTile(
            onTap: () => context.push('/receipts/${receipt.id}'),
            title: Text(receipt.customerName ?? receipt.reference_),
            subtitle: Text(
              '${receipt.reference_} · INV-${receipt.invoiceNumber} · '
              '${BusinessDate.display(receipt.date)}'
              '${receipt.isReversed ? ' · Reversed' : ''}',
            ),
            trailing: Text(
              Money.formatPlain(receipt.amount),
              style: TextStyle(
                fontWeight: FontWeight.w600,
                decoration: receipt.isReversed
                    ? TextDecoration.lineThrough
                    : null,
              ),
            ),
          ),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class ReceiptDetailScreen extends ConsumerStatefulWidget {
  const ReceiptDetailScreen({super.key, required this.id});

  final String id;

  @override
  ConsumerState<ReceiptDetailScreen> createState() =>
      _ReceiptDetailScreenState();
}

class _ReceiptDetailScreenState extends ConsumerState<ReceiptDetailScreen> {
  bool _busy = false;

  Future<void> _reverse(Receipt receipt) async {
    final reversal = await askReversal(
      context,
      title: 'Reverse ${receipt.reference_}?',
      message: 'The customer owes this amount again.',
    );
    if (reversal == null || !mounted) return;
    setState(() => _busy = true);
    final outcome = await submitPosting(
      context,
      ref,
      path: '/sales/receipts/${receipt.id}/reverse',
      body: {'date': reversal.date, 'notes': reversal.notes},
      label: 'Reversal of ${receipt.reference_}',
    );
    if (!mounted) return;
    setState(() => _busy = false);
    reportPosting(context, outcome, 'Payment reversed.');
  }

  @override
  Widget build(BuildContext context) {
    final record = ref.watch(receiptProvider(widget.id));
    final canWrite = ref.watch(permissionsProvider).contains('sales.write');
    if (record case AsyncError(:final ApiException error)
        when error.statusCode == 404) {
      return const RecordUnavailableScreen(title: 'Payment');
    }
    return Scaffold(
      appBar: AppBar(
        title: const Text('Payment received'),
        actions: [
          if (record case AsyncData(value: final receipt))
            ShareButton(
              files: {
                'Share or print receipt': () =>
                    documentFile(ref, receiptDocument(receipt)),
              },
            ),
        ],
      ),
      body: switch (record) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.invalidate(receiptProvider(widget.id)),
        ),
        AsyncData(value: final receipt) => ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text(
              receipt.reference_,
              style: Theme.of(context).textTheme.titleLarge,
            ),
            for (final (label, value) in [
              ('Customer', receipt.customerName ?? '—'),
              ('Date', BusinessDate.display(receipt.date)),
              ('Amount', Money.format(receipt.amount)),
              ('Account', receipt.accountLabel),
              if (receipt.reference.isNotEmpty)
                ('Reference', receipt.reference),
              if (receipt.notes.isNotEmpty) ('Notes', receipt.notes),
              if (receipt.isReversed)
                ('Reversed', BusinessDate.display(receipt.reversedOn)),
            ])
              ListTile(
                contentPadding: EdgeInsets.zero,
                dense: true,
                title: Text(label),
                trailing: Text(value),
              ),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: () => context.push('/invoices/${receipt.invoiceId}'),
              icon: const Icon(Icons.receipt_outlined),
              label: Text('View INV-${receipt.invoiceNumber}'),
            ),
            if (canWrite && !receipt.isReversed) ...[
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _busy ? null : () => _reverse(receipt),
                icon: const Icon(Icons.undo),
                label: const Text('Reverse payment'),
                style: OutlinedButton.styleFrom(
                  foregroundColor: Theme.of(context).colorScheme.error,
                ),
              ),
            ],
          ],
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}
