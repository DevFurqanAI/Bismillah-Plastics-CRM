import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../auth/auth_controller.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/theme.dart';
import '../../common/widgets/app_shell.dart';
import '../../common/widgets/async_view.dart';
import '../../common/widgets/paged_list.dart';
import '../sales_models.dart';
import '../sales_repository.dart';

class InvoiceListScreen extends ConsumerWidget {
  const InvoiceListScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listing = ref.watch(invoiceListProvider);
    final query = ref.watch(invoiceQueryProvider);
    final filter = ref.watch(invoiceFilterProvider);
    final canWrite = ref.watch(permissionsProvider).contains('sales.write');

    return AppShell(
      title: 'Sales invoices',
      actions: [
        TextButton(
          onPressed: () => context.push('/receipts'),
          child: const Text('Receipts'),
        ),
        TextButton(
          onPressed: () => context.push('/transactions/SALE_RETURN'),
          child: const Text('Returns'),
        ),
      ],
      floatingActionButton: canWrite
          ? FloatingActionButton.extended(
              onPressed: () => context.push('/invoices/new'),
              icon: const Icon(Icons.add),
              label: const Text('New invoice'),
            )
          : null,
      body: switch (listing) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.read(invoiceListProvider.notifier).refresh(),
        ),
        AsyncData(:final value) => PagedListView<Invoice>(
          state: value,
          filtered:
              query.search.isNotEmpty ||
              query.filterCount > 0 ||
              filter != InvoiceFilter.all,
          header: Column(
            children: [
              ListFilterBar(
                query: query,
                searchHint: 'Search customer, notes or number…',
                showStatusFilter: false,
                total: value.total,
                filters: invoiceFilters,
                onChanged: ref.read(invoiceQueryProvider.notifier).update,
              ),
              SizedBox(
                height: 48,
                child: ListView(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  children: [
                    for (final option in InvoiceFilter.values)
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: ChoiceChip(
                          label: Text(option.label),
                          selected: option == filter,
                          onSelected: (_) => ref
                              .read(invoiceFilterProvider.notifier)
                              .select(option),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
          emptyTitle: 'No invoices yet',
          emptyMessage: 'Create the first one with the button below.',
          onRefresh: () => ref.read(invoiceListProvider.notifier).refresh(),
          onLoadMore: () => ref.read(invoiceListProvider.notifier).loadMore(),
          itemBuilder: (context, invoice) => _InvoiceTile(
            invoice: invoice,
            onTap: () => context.push('/invoices/${invoice.id}'),
          ),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _InvoiceTile extends StatelessWidget {
  const _InvoiceTile({required this.invoice, required this.onTap});

  final Invoice invoice;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final label = invoice.statusLabel;

    return ListTile(
      onTap: onTap,
      title: Row(
        children: [
          Expanded(
            child: Text(
              invoice.customerName,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontWeight: FontWeight.w500),
            ),
          ),
          Text(
            Money.formatPlain(invoice.total),
            style: const TextStyle(
              fontWeight: FontWeight.w600,
              fontFeatures: tabularFigures,
            ),
          ),
        ],
      ),
      subtitle: Padding(
        padding: const EdgeInsets.only(top: 2),
        child: Row(
          children: [
            Text(
              '${invoice.reference_} · ${BusinessDate.display(invoice.date)}',
            ),
            const Spacer(),
            StatusPill(label, tone: toneForStatus(label)),
          ],
        ),
      ),
    );
  }
}
