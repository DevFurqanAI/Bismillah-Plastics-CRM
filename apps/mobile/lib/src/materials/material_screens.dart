import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../api/api_exception.dart';
import '../api/submission.dart';
import '../auth/auth_controller.dart';
import '../common/business_date.dart';
import '../common/money.dart';
import '../common/paged_query.dart';
import '../common/share_file.dart';
import '../common/theme.dart';
import '../common/widgets/app_shell.dart';
import '../common/widgets/async_view.dart';
import '../common/widgets/date_field.dart';
import '../common/widgets/line_editor.dart';
import '../common/widgets/paged_list.dart';
import '../common/widgets/period_chips.dart';
import '../common/widgets/record_picker.dart';
import '../common/widgets/submission_ui.dart';
import '../common/widgets/unsaved_changes.dart';
import '../transactions/screens/transaction_form_screen.dart';
import '../transactions/transaction_models.dart';
import 'material_models.dart';
import 'material_repository.dart';
import 'material_widgets.dart';

class MaterialListScreen extends ConsumerWidget {
  const MaterialListScreen({super.key});

  Future<SharedFile> _csv(WidgetRef ref) async {
    final rows = await wholeList(
      ref.read(accountClientProvider).client,
      '/materials',
      ref.read(materialQueryProvider).toParams(1),
    );
    return csvFile(
      'materials',
      const [
        'Material',
        'Classification',
        'On hand',
        'Unit',
        'Low-stock threshold',
        'Status',
      ],
      [
        for (final row in rows.map(StockMaterial.fromJson))
          [
            row.name,
            row.classification.label,
            '${row.quantity}',
            row.unit.label,
            row.lowStockThreshold?.toString(),
            row.isActive ? 'Active' : 'Inactive',
          ],
      ],
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listing = ref.watch(materialListProvider);
    final query = ref.watch(materialQueryProvider);
    final permissions = ref.watch(permissionsProvider);
    final scheme = Theme.of(context).colorScheme;
    return AppShell(
      title: 'Materials',
      actions: [
        if (listing case AsyncData(:final value) when value.total > 0)
          ShareButton(files: {'Export as CSV': () => _csv(ref)}),
        PopupMenuButton<String>(
          tooltip: 'Material records',
          onSelected: (route) => context.push(route),
          itemBuilder: (_) => [
            for (final (route, label) in [
              ('/transactions/RECYCLING', 'Recycling'),
              ('/materials/report', 'Stock report'),
              ('/transactions/MATERIAL_COUNT', 'Material counts'),
              ('/transactions/MATERIAL_ADJUSTMENT', 'Material adjustments'),
              ('/transactions/MATERIAL_DAMAGE', 'Damaged materials'),
              if (permissions.contains('stock.write'))
                ('/materials/opening', 'Record opening stock'),
            ])
              PopupMenuItem(value: route, child: Text(label)),
          ],
        ),
      ],
      floatingActionButton: permissions.contains('products.write')
          ? FloatingActionButton.extended(
              onPressed: () => context.push('/materials/new'),
              icon: const Icon(Icons.add),
              label: const Text('New material'),
            )
          : null,
      body: switch (listing) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.read(materialListProvider.notifier).refresh(),
        ),
        AsyncData(:final value) => PagedListView<StockMaterial>(
          state: value,
          header: ListFilterBar(
            query: query,
            total: value.total,
            filters: materialFilters,
            searchHint: 'Name, classification or notes…',
            onChanged: ref.read(materialQueryProvider.notifier).update,
          ),
          filtered:
              query.search.isNotEmpty ||
              query.filterCount > 0 ||
              query.status != 'active',
          emptyTitle: 'No materials yet',
          emptyMessage:
              'Add the dana, scrap and colour the factory uses. Finished '
              'products are under Inventory.',
          onRefresh: ref.read(materialListProvider.notifier).refresh,
          onLoadMore: ref.read(materialListProvider.notifier).loadMore,
          itemBuilder: (context, row) => ListTile(
            onTap: () => context.push('/materials/${row.id}'),
            title: Text(
              row.name,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontWeight: FontWeight.w500),
            ),
            subtitle: Text(
              [
                row.classification.label,
                if (row.isLow) 'Low',
                if (!row.isActive) 'Inactive',
              ].join(' · '),
            ),
            trailing: Text(
              measure(row.quantity, row.unit),
              style: TextStyle(
                fontWeight: FontWeight.w700,
                fontSize: 15,
                color: row.isLow ? scheme.error : null,
              ),
            ),
          ),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class MaterialDetailScreen extends ConsumerStatefulWidget {
  const MaterialDetailScreen({super.key, required this.id});

  final String id;

  @override
  ConsumerState<MaterialDetailScreen> createState() =>
      _MaterialDetailScreenState();
}

class _MaterialDetailScreenState extends ConsumerState<MaterialDetailScreen> {
  bool _busy = false;

  Future<void> _toggle(StockMaterial row) async {
    final verb = row.isActive ? 'Deactivate' : 'Reactivate';
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text('$verb?'),
        content: Text(
          row.isActive
              ? '${row.name} can no longer be bought or used. Its history stays.'
              : '${row.name} can be bought and used again.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: Text(verb),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _busy = true);
    try {
      await ref.read(materialRepositoryProvider).setStatus(row);
      ref.invalidate(materialProvider(row.id));
      ref.invalidate(materialListProvider);
      if (mounted) showSuccess(context, '${verb}d.');
    } on ApiException catch (failure) {
      if (mounted) showApiError(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _open(Widget screen) =>
      Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => screen));

  @override
  Widget build(BuildContext context) {
    final record = ref.watch(materialProvider(widget.id));
    final permissions = ref.watch(permissionsProvider);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Material'),
        actions: [
          if (record case AsyncData(:final value)
              when permissions.contains('products.write'))
            IconButton(
              icon: const Icon(Icons.edit_outlined),
              tooltip: 'Edit',
              onPressed: () => _open(MaterialFormScreen(existing: value)),
            ),
        ],
      ),
      body: switch (record) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.invalidate(materialProvider(widget.id)),
        ),
        AsyncData(:final value) => _details(value, permissions),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }

  Widget _details(StockMaterial row, Set<String> permissions) {
    final theme = Theme.of(context);
    final style = OutlinedButton.styleFrom(
      padding: const EdgeInsets.symmetric(vertical: 14),
    );
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(row.name, style: theme.textTheme.headlineSmall),
        const SizedBox(height: 4),
        Text(
          row.isActive ? row.classification.label : 'Inactive',
          style: theme.textTheme.bodyMedium?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
          ),
        ),
        const SizedBox(height: 16),
        for (final (label, value) in [
          ('On hand', measure(row.quantity, row.unit)),
          ('Low stock alert', measure(row.lowStockThreshold, row.unit)),
          if (row.notes.isNotEmpty) ('Description', row.notes),
        ])
          ListTile(
            contentPadding: EdgeInsets.zero,
            dense: true,
            title: Text(label),
            subtitle: Text(
              value,
              style: theme.textTheme.bodyLarge?.copyWith(
                color: label == 'On hand' && row.isLow
                    ? theme.colorScheme.error
                    : null,
              ),
            ),
          ),
        const SizedBox(height: 8),
        FilledButton.tonalIcon(
          onPressed: () => showModalBottomSheet<void>(
            context: context,
            isScrollControlled: true,
            showDragHandle: true,
            builder: (_) => _MovementsSheet(material: row),
          ),
          icon: const Icon(Icons.history),
          label: const Text('Stock history'),
          style: FilledButton.styleFrom(
            padding: const EdgeInsets.symmetric(vertical: 14),
          ),
        ),
        if (row.isActive && permissions.contains('erp.write'))
          for (final (kind, label) in const [
            (TxKind.materialCount, 'Record a count'),
            (TxKind.materialAdjustment, 'Adjust stock'),
            (TxKind.materialDamage, 'Record damage'),
          ]) ...[
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: () => _open(
                TransactionFormScreen(
                  kind: kind,
                  material: pickedMaterial(row),
                ),
              ),
              icon: Icon(kind.icon),
              label: Text(label),
              style: style,
            ),
          ],
        if (row.isActive && permissions.contains('stock.write')) ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: () =>
                _open(MaterialOpeningScreen(material: pickedMaterial(row))),
            icon: const Icon(Icons.flag_outlined),
            label: const Text('Record opening stock'),
            style: style,
          ),
        ],
        if (permissions.contains('products.write')) ...[
          const SizedBox(height: 24),
          OutlinedButton.icon(
            onPressed: _busy ? null : () => _toggle(row),
            icon: Icon(row.isActive ? Icons.block : Icons.check_circle_outline),
            label: Text(row.isActive ? 'Deactivate' : 'Reactivate'),
            style: style,
          ),
        ],
      ],
    );
  }
}

class _MovementsSheet extends ConsumerWidget {
  const _MovementsSheet({required this.material});

  final StockMaterial material;

  Future<SharedFile> _csv(WidgetRef ref) async {
    final range = ref.read(materialPeriodProvider(material.id))?.range;
    final rows = await wholeList(
      ref.read(accountClientProvider).client,
      '/materials/${material.id}/movements',
      {
        if (range != null) ...{'from': range.from, 'to': range.to},
      },
    );
    return csvFile(
      'material-movements',
      const ['Date', 'Movement', 'Quantity', 'Unit', 'Notes', 'Recorded by'],
      [
        for (final row in rows.map(MaterialMovement.fromJson))
          [
            BusinessDate.display(row.date),
            row.label,
            '${row.quantity}',
            material.unit.label,
            row.notes,
            row.actorName,
          ],
      ],
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final provider = materialMovementsProvider(material.id);
    final movements = ref.watch(provider);
    return SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.75,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 8, 8),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    material.name,
                    style: theme.textTheme.titleMedium,
                  ),
                ),
                Text(
                  measure(material.quantity, material.unit),
                  style: theme.textTheme.bodySmall,
                ),
                if (movements case AsyncData(:final value) when value.total > 0)
                  ShareButton(files: {'Export as CSV': () => _csv(ref)}),
              ],
            ),
          ),
          PeriodChips(
            value: ref.watch(materialPeriodProvider(material.id)),
            allowAll: true,
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            onChanged: ref
                .read(materialPeriodProvider(material.id).notifier)
                .select,
          ),
          const Divider(height: 1),
          Expanded(
            child: switch (movements) {
              AsyncError(:final error) => ErrorState(
                error: error,
                onRetry: () => ref.invalidate(provider),
              ),
              AsyncData(:final value) => PagedListView<MaterialMovement>(
                state: value,
                filtered:
                    ref.watch(materialPeriodProvider(material.id)) != null,
                emptyTitle: 'No movements yet',
                emptyMessage:
                    'Purchases, recycling, production and corrections of this '
                    'material will appear here.',
                onRefresh: ref.read(provider.notifier).refresh,
                onLoadMore: ref.read(provider.notifier).loadMore,
                itemBuilder: (context, row) {
                  final adds = row.quantity > Decimal.zero;
                  return ListTile(
                    dense: true,
                    title: Text(row.label),
                    subtitle: Text(
                      [
                        BusinessDate.display(row.date),
                        if (row.actorName != null) row.actorName!,
                        if (row.notes.isNotEmpty) row.notes,
                      ].join(' · '),
                    ),
                    onTap: row.transactionId == null
                        ? null
                        : () {
                            Navigator.pop(context);
                            context.push(
                              '/transactions/detail/${row.transactionId}',
                            );
                          },
                    trailing: Text(
                      '${adds ? '+' : ''}${measure(row.quantity, material.unit)}',
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        color: adds
                            ? theme.colorScheme.primary
                            : theme.colorScheme.error,
                      ),
                    ),
                  );
                },
              ),
              _ => const Center(child: CircularProgressIndicator()),
            },
          ),
        ],
      ),
    );
  }
}

/// Create or edit a material. [existing] null means create.
class MaterialFormScreen extends ConsumerStatefulWidget {
  const MaterialFormScreen({super.key, this.existing});

  final StockMaterial? existing;

  @override
  ConsumerState<MaterialFormScreen> createState() => _MaterialFormScreenState();
}

class _MaterialFormScreenState extends ConsumerState<MaterialFormScreen> {
  late final _name = TextEditingController(text: widget.existing?.name);
  late final _notes = TextEditingController(text: widget.existing?.notes);
  late final _threshold = TextEditingController(
    text: widget.existing?.lowStockThreshold?.toString(),
  );
  late MaterialClass? _class = widget.existing?.classification;
  late MaterialUnit _unit = widget.existing?.unit ?? MaterialUnit.kg;
  bool _busy = false;
  bool _submitted = false;
  Map<String, List<String>> _errors = const {};
  late final String _initial;

  String _snapshot() =>
      [_name.text, _notes.text, _threshold.text, _class, _unit].join('\u0000');

  @override
  void initState() {
    super.initState();
    _initial = _snapshot();
  }

  @override
  void dispose() {
    _name.dispose();
    _notes.dispose();
    _threshold.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    final name = _name.text.trim(), existing = widget.existing;
    if (name.isEmpty || _class == null) {
      showApiError(
        context,
        ApiException.local('Enter a name and choose a classification.'),
      );
      return;
    }
    final body = {
      'name': name,
      'classification': _class!.wire,
      'unit': _unit.wire,
      'notes': _notes.text.trim(),
      'lowStockThreshold': _threshold.text.isEmpty
          ? null
          : moneyBody(_threshold.text),
      if (existing != null) 'revision': existing.revision,
    };
    setState(() {
      _busy = true;
      _errors = const {};
    });
    try {
      if (existing != null) {
        await ref.read(materialRepositoryProvider).update(existing.id, body);
        ref.invalidate(materialProvider(existing.id));
      } else {
        final outcome = await submitPosting(
          context,
          ref,
          path: '/materials',
          body: body,
          label: 'New material $name',
        );
        if (!mounted) return;
        if (outcome is SubmissionRejected) throw outcome.failure;
        if (outcome is SubmissionUnresolved) {
          _submitted = true;
          reportPosting(context, outcome, '');
          Navigator.pop(context, true);
          return;
        }
      }
      ref.invalidate(materialListProvider);
      if (!mounted) return;
      showSuccess(
        context,
        existing == null ? 'Material created.' : 'Material updated.',
      );
      _submitted = true;
      Navigator.pop(context, true);
    } on ApiException catch (failure) {
      if (!mounted) return;
      setState(() => _errors = failure.fieldErrors);
      showApiError(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => UnsavedChangesGuard(
    hasChanges: () => !_submitted && _snapshot() != _initial,
    child: Scaffold(
      appBar: AppBar(
        title: Text(widget.existing == null ? 'New material' : 'Edit material'),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextFormField(
            controller: _name,
            enabled: !_busy,
            maxLength: 160,
            decoration: InputDecoration(
              labelText: 'Name *',
              border: const OutlineInputBorder(),
              errorText: _errors['name']?.first,
            ),
          ),
          const SizedBox(height: 8),
          ClassDropdown(
            label: 'Classification',
            value: _class,
            options: MaterialClass.values,
            onChanged: _busy ? null : (value) => setState(() => _class = value),
          ),
          DropdownButtonFormField<MaterialUnit>(
            initialValue: _unit,
            isExpanded: true,
            decoration: const InputDecoration(
              labelText: 'Unit *',
              helperText:
                  'The unit and classification are fixed once the material has '
                  'been bought or used. Units are never converted.',
              helperMaxLines: 3,
              border: OutlineInputBorder(),
            ),
            items: [
              for (final unit in MaterialUnit.values)
                DropdownMenuItem(value: unit, child: Text(unit.label)),
            ],
            onChanged: _busy
                ? null
                : (value) => setState(() {
                    _unit = value!;
                    if (_unit == MaterialUnit.piece) _threshold.clear();
                  }),
          ),
          const SizedBox(height: 16),
          QuantityField(
            controller: _threshold,
            label: 'Low stock alert at',
            unit: _unit,
            enabled: !_busy,
            onChanged: () => setState(() {}),
          ),
          TextField(
            controller: _notes,
            enabled: !_busy,
            maxLines: 3,
            maxLength: 1000,
            decoration: const InputDecoration(
              labelText: 'Description (optional)',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _busy ? null : _submit,
            style: FilledButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: 16),
            ),
            child: Text(
              _busy
                  ? 'Saving…'
                  : widget.existing == null
                  ? 'Create material'
                  : 'Save changes',
            ),
          ),
        ],
      ),
    ),
  );
}

/// What was there when a material was first tracked. The server takes it once
/// per material; later differences are counts or adjustments.
class MaterialOpeningScreen extends ConsumerStatefulWidget {
  const MaterialOpeningScreen({super.key, this.material});

  final PickedRecord? material;

  @override
  ConsumerState<MaterialOpeningScreen> createState() =>
      _MaterialOpeningScreenState();
}

class _MaterialOpeningScreenState extends ConsumerState<MaterialOpeningScreen> {
  final _quantity = TextEditingController();
  final _notes = TextEditingController();
  late PickedRecord? _material = widget.material;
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
    final material = _material, quantity = Money.typed(_quantity.text);
    if (material == null || quantity <= Decimal.zero) {
      showApiError(
        context,
        ApiException.local('Select a material and enter the quantity counted.'),
      );
      return;
    }
    setState(() => _busy = true);
    final outcome = await submitPosting(
      context,
      ref,
      path: '/materials/opening',
      body: {
        'materialId': material.id,
        'quantity': '$quantity',
        'date': _date,
        'notes': _notes.text.trim(),
      },
      label:
          'Opening stock · ${measure(quantity, material.unit)} of '
          '${material.name}',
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
        (_material != widget.material ||
            _quantity.text.isNotEmpty ||
            _notes.text.isNotEmpty),
    child: Scaffold(
      appBar: AppBar(title: const Text('Opening material stock')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          MaterialPickerField(
            label: 'Material',
            value: _material,
            enabled: !_busy,
            onChanged: (value) => setState(() {
              _material = value;
              _quantity.clear();
            }),
          ),
          BusinessDateField(
            value: _date,
            enabled: !_busy,
            onChanged: (value) => setState(() => _date = value),
          ),
          QuantityField(
            controller: _quantity,
            label: 'Quantity counted',
            unit: _material?.unit,
            enabled: !_busy,
            onChanged: () => setState(() {}),
          ),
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

/// Every material over a period, each in its own unit. Nothing is added up
/// across materials: kilograms and bags have no common total.
class MaterialReportScreen extends ConsumerWidget {
  const MaterialReportScreen({super.key});

  Future<SharedFile> _csv(WidgetRef ref) async {
    final rows = await wholeList(
      ref.read(accountClientProvider).client,
      '/materials/report',
      ref
          .read(materialReportQueryProvider)
          .toParams(1, allow: ListQuery.materialReport),
    );
    return csvFile(
      'material-stock-report',
      [
        'Material',
        'Classification',
        'Unit',
        ...MaterialReportRow.columns.values,
      ],
      [
        for (final row in rows.map(MaterialReportRow.fromJson))
          [
            row.name,
            row.classification.label,
            row.unit.label,
            for (final figure in row.figures.values) '$figure',
          ],
      ],
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listing = ref.watch(materialReportProvider);
    final query = ref.watch(materialReportQueryProvider);
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Material stock report'),
        actions: [
          if (listing case AsyncData(:final value) when value.total > 0)
            ShareButton(files: {'Export as CSV': () => _csv(ref)}),
        ],
      ),
      body: switch (listing) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.read(materialReportProvider.notifier).refresh(),
        ),
        AsyncData(:final value) => PagedListView<MaterialReportRow>(
          state: value,
          header: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ListFilterBar(
                query: query,
                total: value.total,
                filters: materialReportFilters,
                showStatusFilter: false,
                searchHint: 'Name or classification…',
                onChanged: ref
                    .read(materialReportQueryProvider.notifier)
                    .update,
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
                child: Text(
                  'Each material is in its own unit. Quantities used in '
                  'production are usually the workers’ estimates.',
                  style: theme.textTheme.bodySmall,
                ),
              ),
            ],
          ),
          filtered: query.search.isNotEmpty || query.filterCount > 0,
          emptyTitle: 'No materials yet',
          emptyMessage: 'Add materials under Materials first.',
          onRefresh: ref.read(materialReportProvider.notifier).refresh,
          onLoadMore: ref.read(materialReportProvider.notifier).loadMore,
          itemBuilder: (context, row) => ListTile(
            onTap: () => context.push('/materials/${row.id}'),
            title: Text(row.name, overflow: TextOverflow.ellipsis),
            subtitle: Text(
              [
                row.classification.label,
                for (final MapEntry(:key, :value) in row.figures.entries)
                  if (key != 'closing' &&
                      (key == 'opening' || value != Decimal.zero))
                    '${MaterialReportRow.columns[key]} $value',
              ].join(' · '),
            ),
            trailing: Text(
              measure(row.figures['closing'], row.unit),
              style: const TextStyle(
                fontWeight: FontWeight.w700,
                fontFeatures: tabularFigures,
              ),
            ),
          ),
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}
