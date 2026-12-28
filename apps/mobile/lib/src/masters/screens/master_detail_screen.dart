import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../api/api_exception.dart';
import '../../auth/auth_controller.dart';
import '../../common/money.dart';
import '../../common/widgets/async_view.dart';
import '../master_models.dart';
import '../master_repository.dart';
import 'master_form_screen.dart';

class MasterDetailScreen extends ConsumerWidget {
  const MasterDetailScreen({super.key, required this.kind, required this.id});

  final MasterKind kind;
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final record = ref.watch(masterRecordProvider((kind, id)));
    final canWrite = ref
        .watch(permissionsProvider)
        .contains(kind.writePermission);

    return Scaffold(
      appBar: AppBar(
        title: Text(kind.singular),
        actions: [
          if (canWrite)
            switch (record) {
              AsyncData(:final value) => IconButton(
                icon: const Icon(Icons.edit_outlined),
                tooltip: 'Edit',
                onPressed: () async {
                  final saved = await Navigator.push<bool>(
                    context,
                    MaterialPageRoute(
                      builder: (_) =>
                          MasterFormScreen(kind: kind, existing: value),
                    ),
                  );
                  if (saved ?? false) {
                    ref.invalidate(masterRecordProvider((kind, id)));
                  }
                },
              ),
              _ => const SizedBox.shrink(),
            },
        ],
      ),
      body: switch (record) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.invalidate(masterRecordProvider((kind, id))),
        ),
        AsyncData(:final value) => _Details(
          kind: kind,
          record: value,
          canWrite: canWrite,
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _Details extends ConsumerStatefulWidget {
  const _Details({
    required this.kind,
    required this.record,
    required this.canWrite,
  });

  final MasterKind kind;
  final MasterRecord record;
  final bool canWrite;

  @override
  ConsumerState<_Details> createState() => _DetailsState();
}

class _DetailsState extends ConsumerState<_Details> {
  bool _busy = false;

  Future<void> _toggleStatus() async {
    final record = widget.record;
    final activating = !record.isActive;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(activating ? 'Reactivate?' : 'Deactivate?'),
        content: Text(
          activating
              ? '${record.name} will be selectable in new documents again.'
              : '${record.name} will be hidden from new documents. Existing '
                    'records keep their history.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(activating ? 'Reactivate' : 'Deactivate'),
          ),
        ],
      ),
    );
    if (!(confirmed ?? false)) return;

    setState(() => _busy = true);
    try {
      await ref
          .read(masterRepositoryProvider)
          .setStatus(
            widget.kind,
            record.id,
            isActive: activating,
            revision: record.revision,
          );
      ref.invalidate(masterRecordProvider((widget.kind, record.id)));
      ref.read(masterListProvider(widget.kind).notifier).refresh();
      if (mounted) {
        showSuccess(context, activating ? 'Reactivated.' : 'Deactivated.');
      }
    } on ApiException catch (failure) {
      if (mounted) showApiError(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final record = widget.record;
    final theme = Theme.of(context);
    final product = record is Product ? record : null;
    final party = record is Party ? record : null;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                record.name,
                style: theme.textTheme.headlineSmall?.copyWith(
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            if (!record.isActive)
              Chip(
                label: const Text('Inactive'),
                visualDensity: VisualDensity.compact,
              ),
          ],
        ),
        const SizedBox(height: 20),

        if (product != null) ...[
          _Row('Selling price', Money.format(product.sellingPrice)),
          _Row(
            'Cost price',
            Money.format(product.costPrice, unavailable: 'Not recorded'),
            // Spell out the consequence rather than leaving a blank field.
            note: product.costPrice == null
                ? 'Profit and stock valuation stay unavailable until a cost is '
                      'entered.'
                : null,
          ),
          if (product.size.isNotEmpty) _Row('Size', product.size),
          _Row(
            'Made from',
            product.variant?.label ?? 'Not set',
            note: product.variant == null
                ? 'Say whether it is made from pure or recycled dana before '
                      'recording its production.'
                : null,
          ),
          _Row(
            'Low stock alert',
            product.lowStockThreshold == null
                ? 'Not set'
                : '${product.lowStockThreshold} units',
          ),
        ],

        if (party != null) ...[
          if (party.contactName.isNotEmpty) _Row('Contact', party.contactName),
          if (party.phone.isNotEmpty) _Row('Phone', party.phone),
          if (party.email.isNotEmpty) _Row('Email', party.email),
          if (party.city.isNotEmpty) _Row('City', party.city),
          if (party.address.isNotEmpty) _Row('Address', party.address),
        ],

        if (record.notes.isNotEmpty) _Row('Notes', record.notes),

        if (product?.variant case final variant? when widget.canWrite)
          OutlinedButton.icon(
            onPressed: () => Navigator.push<bool>(
              context,
              MaterialPageRoute(
                builder: (_) =>
                    MasterFormScreen(kind: widget.kind, like: product),
              ),
            ),
            icon: const Icon(Icons.copy_outlined),
            label: Text('Add the ${variant.other.name} version'),
            style: OutlinedButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: 14),
            ),
          ),

        // Parties have a ledger; products do not.
        if (party != null) ...[
          const SizedBox(height: 8),
          FilledButton.tonalIcon(
            onPressed: () => context.push(
              '/ledgers/${widget.kind == MasterKind.customers ? 'customers' : 'suppliers'}'
              '/${record.id}',
            ),
            icon: const Icon(Icons.receipt_long_outlined),
            label: Text(
              widget.kind == MasterKind.customers
                  ? 'View customer ledger'
                  : 'View supplier ledger',
            ),
            style: FilledButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: 14),
            ),
          ),
        ],

        if (widget.kind == MasterKind.customers) ...[
          const SizedBox(height: 8),
          OutlinedButton.icon(
            onPressed: () => context.push('/customer-prices/${record.id}'),
            icon: const Icon(Icons.sell_outlined),
            label: const Text('Customer prices'),
            style: OutlinedButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: 14),
            ),
          ),
        ],

        if (widget.canWrite) ...[
          const SizedBox(height: 24),
          OutlinedButton.icon(
            onPressed: _busy ? null : _toggleStatus,
            icon: Icon(
              record.isActive ? Icons.block : Icons.check_circle_outline,
            ),
            label: Text(record.isActive ? 'Deactivate' : 'Reactivate'),
            style: OutlinedButton.styleFrom(
              foregroundColor: record.isActive ? theme.colorScheme.error : null,
              padding: const EdgeInsets.symmetric(vertical: 14),
            ),
          ),
        ],
      ],
    );
  }
}

class _Row extends StatelessWidget {
  const _Row(this.label, this.value, {this.note});

  final String label;
  final String value;
  final String? note;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 2),
          Text(value, style: theme.textTheme.bodyLarge),
          if (note != null) ...[
            const SizedBox(height: 4),
            Text(
              note!,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
                fontStyle: FontStyle.italic,
              ),
            ),
          ],
        ],
      ),
    );
  }
}
