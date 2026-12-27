import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../common/business_date.dart';
import '../common/money.dart';
import '../common/widgets/async_view.dart';
import '../common/widgets/line_editor.dart';
import '../common/widgets/paged_list.dart';
import '../common/widgets/submission_ui.dart';
import '../sales/sales_repository.dart';
import 'settlement.dart';

/// What a payment settles, or what settles a document. [ofSource] shows the
/// documents; otherwise the payments and credits.
class AllocationList extends ConsumerStatefulWidget {
  const AllocationList({
    super.key,
    required this.rows,
    required this.ofSource,
    required this.canWrite,
  });

  final List<Allocation> rows;
  final bool ofSource;
  final bool canWrite;

  @override
  ConsumerState<AllocationList> createState() => _AllocationListState();
}

class _AllocationListState extends ConsumerState<AllocationList> {
  bool _busy = false;

  Future<void> _remove(Allocation row) async {
    final reason = await showDialog<String>(
      context: context,
      builder: (_) => _ReasonDialog(row: row),
    );
    if (reason == null || !mounted || _busy) return;
    setState(() => _busy = true);
    final outcome = await submitPosting(
      context,
      ref,
      path: '/erp/allocations/${row.id}/release',
      body: {'notes': reason},
      label: 'Removing ${row.source.reference} from ${row.target.reference}',
    );
    if (!mounted) return;
    setState(() => _busy = false);
    reportPosting(context, outcome, 'Allocation removed.');
  }

  @override
  Widget build(BuildContext context) {
    if (widget.rows.isEmpty) return const SizedBox.shrink();
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 8),
        Text(
          widget.ofSource ? 'Allocated to' : 'Settled by payments and credits',
          style: theme.textTheme.titleSmall,
        ),
        for (final row in widget.rows)
          Builder(
            builder: (context) {
              final other = widget.ofSource ? row.target : row.source;
              return ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text('${other.label} ${other.reference}'),
                subtitle: Text(
                  row.isActive
                      ? BusinessDate.display(row.date)
                      : 'Removed ${BusinessDate.display(row.releasedOn!)}',
                ),
                onTap: () => context.push(other.route),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      Money.formatPlain(row.amount),
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        decoration: row.isActive
                            ? null
                            : TextDecoration.lineThrough,
                      ),
                    ),
                    if (row.isActive && widget.canWrite)
                      IconButton(
                        icon: const Icon(Icons.link_off, size: 18),
                        tooltip: 'Remove allocation',
                        onPressed: _busy ? null : () => _remove(row),
                      ),
                  ],
                ),
              );
            },
          ),
      ],
    );
  }
}

class _ReasonDialog extends StatefulWidget {
  const _ReasonDialog({required this.row});

  final Allocation row;

  @override
  State<_ReasonDialog> createState() => _ReasonDialogState();
}

class _ReasonDialogState extends State<_ReasonDialog> {
  final _reason = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Remove allocation?'),
    scrollable: true,
    content: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          '${Money.format(widget.row.amount)} will be outstanding on '
          '${widget.row.target.reference} again. No money moves.',
        ),
        const SizedBox(height: 16),
        TextField(
          controller: _reason,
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
            : () => Navigator.pop(context, _reason.text.trim()),
        child: const Text('Remove'),
      ),
    ],
  );
}

/// Asks what one damaged unit cost. Null when backed out.
Future<({String cost, String reason})?> askUnitCost(
  BuildContext context,
  String date,
) => showDialog(context: context, builder: (_) => _CostDialog(date));

class _CostDialog extends StatefulWidget {
  const _CostDialog(this.date);

  final String date;

  @override
  State<_CostDialog> createState() => _CostDialogState();
}

class _CostDialogState extends State<_CostDialog> {
  final _cost = TextEditingController();
  final _reason = TextEditingController();

  @override
  void dispose() {
    _cost.dispose();
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final cost = Money.typed(_cost.text);
    final ready = cost > Decimal.zero && _reason.text.trim().isNotEmpty;
    return AlertDialog(
      title: const Text('Cost of this damage'),
      scrollable: true,
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            'Enter what one unit cost on ${BusinessDate.display(widget.date)}, '
            'from a bill or your records. The damage itself does not change.',
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _cost,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [moneyInput],
            decoration: const InputDecoration(
              labelText: 'Unit cost (PKR) *',
              border: OutlineInputBorder(),
            ),
            onChanged: (_) => setState(() {}),
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _reason,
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
          onPressed: ready
              ? () => Navigator.pop(context, (
                  cost: Money.toRequest(cost),
                  reason: _reason.text.trim(),
                ))
              : null,
          child: const Text('Save cost'),
        ),
      ],
    );
  }
}

class ChildList extends StatelessWidget {
  const ChildList({
    super.key,
    required this.title,
    required this.prefix,
    required this.rows,
  });

  final String title;
  final String prefix;
  final List<ChildRecord> rows;

  @override
  Widget build(BuildContext context) => rows.isEmpty
      ? const SizedBox.shrink()
      : Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const SizedBox(height: 8),
            Text(title, style: Theme.of(context).textTheme.titleSmall),
            for (final row in rows)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text('$prefix-${row.number}'),
                subtitle: Text(
                  '${BusinessDate.display(row.date)}'
                  '${row.reversed ? ' · Reversed' : ''}',
                ),
                trailing: Text(
                  Money.formatPlain(row.amount),
                  style: TextStyle(
                    fontWeight: FontWeight.w600,
                    decoration: row.reversed
                        ? TextDecoration.lineThrough
                        : null,
                  ),
                ),
                onTap: () => context.push('/transactions/detail/${row.id}'),
              ),
          ],
        );
}

/// The names and addresses a posted document was issued with. When they were
/// never kept it says so, and does not offer today's instead.
class IssuedDetails extends StatelessWidget {
  const IssuedDetails(this.issued, {super.key});

  final IssuedAs? issued;

  @override
  Widget build(BuildContext context) {
    final details = issued;
    return ExpansionTile(
      tilePadding: EdgeInsets.zero,
      childrenPadding: const EdgeInsets.only(bottom: 12),
      expandedCrossAxisAlignment: CrossAxisAlignment.start,
      title: Text(
        'Details at time of issue',
        style: Theme.of(context).textTheme.titleSmall,
      ),
      children: [
        if (details == null)
          const Text('These were not recorded for this document.')
        else ...[
          Text(details.business),
          if (details.party.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text('For\n${details.party}'),
          ],
        ],
      ],
    );
  }
}

/// Payments and credits of one party that are not matched to anything yet.
class OpenCreditsScreen extends ConsumerWidget {
  const OpenCreditsScreen({super.key, required this.scope, required this.id});

  final LedgerScope scope;
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final key = (scope: scope, id: id, side: OpenSide.credits);
    final items = ref.watch(openItemsProvider(key));
    final controller = ref.read(openItemsProvider(key).notifier);
    return Scaffold(
      appBar: AppBar(title: const Text('Unallocated amounts')),
      body: switch (items) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.invalidate(openItemsProvider(key)),
        ),
        AsyncData(:final value) => PagedListView<OpenItem>(
          state: value,
          emptyTitle: 'Nothing unallocated',
          emptyMessage: 'Every payment and credit is matched to a document.',
          onRefresh: controller.refresh,
          onLoadMore: controller.loadMore,
          header: const Padding(
            padding: EdgeInsets.all(16),
            child: Text('Open one to allocate or refund it.'),
          ),
          itemBuilder: (context, item) => ListTile(
            title: Text('${item.record.label} ${item.record.reference}'),
            subtitle: Text(
              '${BusinessDate.display(item.date)} · '
              '${Money.formatPlain(item.amount)} in all',
            ),
            trailing: Text(
              Money.formatPlain(item.remaining),
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            onTap: () => context.push(item.record.route),
          ),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}
