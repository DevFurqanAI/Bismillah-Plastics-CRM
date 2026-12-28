import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_client.dart';
import '../../masters/master_models.dart';
import '../../materials/material_models.dart';
import '../../masters/master_repository.dart';
import '../../registers/register_models.dart';
import '../../registers/register_repository.dart';
import '../money.dart';
import '../paged_query.dart';
import 'async_view.dart';

/// A chosen record: its id, the name to display, and what tells it apart from
/// others of the same name.
class PickedRecord {
  const PickedRecord(
    this.id,
    this.name, {
    this.detail = '',
    this.rate,
    this.unit,
    this.variant,
  });

  final String id;
  final String name;
  final String detail;

  /// A product's standard selling price, as the API writes it.
  final String? rate;

  /// What a material is weighed or counted in.
  final MaterialUnit? unit;

  /// Which dana a product is made from, once somebody has said.
  final ProductVariant? variant;
}

/// Loads one page of choices.
typedef PickerLoad = Future<ApiPage<PickedRecord>> Function(
  WidgetRef ref,
  String search,
  int page,
);

/// Tap-to-open field for choosing one record.
///
/// Every choice of record in the app goes through this: the lists can be long,
/// so it searches on the server and pages as it scrolls, and nothing is out of
/// reach because it fell past the end of a dropdown.
class PickerField extends StatelessWidget {
  const PickerField({
    super.key,
    required this.label,
    required this.noun,
    required this.load,
    required this.value,
    required this.onChanged,
    this.optional = false,
    this.enabled = true,
    this.errorText,
  });

  final String label;

  /// Lower case, for "Select account" and "No matching account".
  final String noun;
  final PickerLoad load;
  final PickedRecord? value;
  final ValueChanged<PickedRecord?> onChanged;

  /// Allows clearing the choice again.
  final bool optional;
  final bool enabled;
  final String? errorText;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final picked = value;
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: InkWell(
        onTap: enabled
            ? () async {
                final next = await showModalBottomSheet<PickedRecord>(
                  context: context,
                  isScrollControlled: true,
                  showDragHandle: true,
                  builder: (_) => _PickerSheet(noun: noun, load: load),
                );
                if (next != null) onChanged(next);
              }
            : null,
        child: InputDecorator(
          decoration: InputDecoration(
            labelText: optional ? '$label (optional)' : '$label *',
            border: const OutlineInputBorder(),
            errorText: errorText,
            suffixIcon: optional && picked != null && enabled
                ? IconButton(
                    icon: const Icon(Icons.clear),
                    tooltip: 'Clear $noun',
                    onPressed: () => onChanged(null),
                  )
                : const Icon(Icons.search),
          ),
          child: Text(
            picked == null
                ? 'Select $noun'
                : picked.detail.isEmpty
                ? picked.name
                : '${picked.name} · ${picked.detail}',
            style: picked == null
                ? TextStyle(color: theme.colorScheme.onSurfaceVariant)
                : null,
            overflow: TextOverflow.ellipsis,
          ),
        ),
      ),
    );
  }
}

/// Chooses an active product, customer or supplier. The server rejects
/// inactive ones on a new document with 409 INACTIVE_RECORD.
class RecordPickerField extends StatelessWidget {
  const RecordPickerField({
    super.key,
    required this.kind,
    required this.label,
    required this.value,
    required this.onChanged,
    this.optional = false,
    this.includeInactive = false,
    this.enabled = true,
    this.errorText,
  });

  final MasterKind kind;
  final String label;
  final PickedRecord? value;
  final ValueChanged<PickedRecord?> onChanged;
  final bool optional;

  /// For filters: an inactive record still has a history to look through.
  final bool includeInactive;
  final bool enabled;
  final String? errorText;

  @override
  Widget build(BuildContext context) => PickerField(
    label: label,
    noun: kind.singular.toLowerCase(),
    value: value,
    onChanged: onChanged,
    optional: optional,
    enabled: enabled,
    errorText: errorText,
    load: (ref, search, page) async {
      final found = await ref
          .read(masterRepositoryProvider)
          .list(
            kind,
            ListQuery(
              search: search,
              status: includeInactive ? 'all' : 'active',
            ),
            page,
          );
      return found.map(
        (row) => switch (row) {
          Product() => PickedRecord(
            row.id,
            row.label,
            detail: row.size,
            variant: row.variant,
            rate: Money.toRequest(row.sellingPrice),
          ),
          Party() => PickedRecord(
            row.id,
            row.name,
            detail: [
              row.city,
              row.phone,
            ].where((part) => part.isNotEmpty).join(' · '),
          ),
          _ => PickedRecord(row.id, row.name),
        },
      );
    },
  );
}

/// Chooses an active account, employee or expense category.
class RegisterPickerField extends StatelessWidget {
  const RegisterPickerField({
    super.key,
    required this.kind,
    required this.label,
    required this.value,
    required this.onChanged,
    this.optional = false,
    this.includeInactive = false,
    this.enabled = true,
  });

  final RegisterKind kind;
  final String label;
  final PickedRecord? value;
  final ValueChanged<PickedRecord?> onChanged;
  final bool optional;

  /// For filters: an inactive record still has a history to look through.
  final bool includeInactive;
  final bool enabled;

  @override
  Widget build(BuildContext context) => PickerField(
    label: label,
    noun: kind.singular.toLowerCase(),
    value: value,
    onChanged: onChanged,
    optional: optional,
    enabled: enabled,
    load: (ref, search, page) async {
      final found = await ref
          .read(registerRepositoryProvider)
          .list(
            kind,
            ListQuery(
              search: search,
              status: includeInactive ? 'all' : 'active',
            ),
            page,
          );
      return found.map(
        (row) => PickedRecord(
          row.id,
          row.name,
          detail: switch (row) {
            PaymentAccount() => row.isBank ? 'Bank' : 'Cash',
            Employee() => row.designation,
            _ => '',
          },
        ),
      );
    },
  );
}

class _PickerSheet extends ConsumerStatefulWidget {
  const _PickerSheet({required this.noun, required this.load});

  final String noun;
  final PickerLoad load;

  @override
  ConsumerState<_PickerSheet> createState() => _PickerSheetState();
}

class _PickerSheetState extends ConsumerState<_PickerSheet> {
  final _search = TextEditingController();
  final _scroll = ScrollController();
  Timer? _debounce;

  /// Advances with every new search, so a slow reply to an earlier one is not
  /// shown under the current text.
  int _generation = 0;
  PagedState<PickedRecord> _state = const PagedState(loadingMore: true);

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.extentAfter < 300) unawaited(_more());
    });
    unawaited(_restart());
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _restart() {
    _generation++;
    setState(() => _state = const PagedState());
    return _fetch();
  }

  Future<void> _more() async {
    if (_state.loadingMore || _state.error != null || !_state.hasMore) return;
    await _fetch();
  }

  Future<void> _fetch() async {
    final mine = _generation;
    final before = _state;
    setState(
      () => _state = before.copyWith(loadingMore: true, clearError: true),
    );
    PagedState<PickedRecord> next;
    try {
      next = before.append(
        await widget.load(ref, _search.text.trim(), before.page + 1),
      );
    } on Object catch (error) {
      next = before.copyWith(loadingMore: false, error: error);
    }
    if (mounted && mine == _generation) setState(() => _state = next);
  }

  void _typed(String _) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), _restart);
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.7,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
              child: TextField(
                controller: _search,
                autofocus: true,
                textInputAction: TextInputAction.search,
                decoration: InputDecoration(
                  hintText: 'Search ${widget.noun}…',
                  prefixIcon: const Icon(Icons.search),
                  border: const OutlineInputBorder(),
                  isDense: true,
                ),
                onChanged: _typed,
              ),
            ),
            Expanded(child: _results()),
          ],
        ),
      ),
    );
  }

  Widget _results() {
    final state = _state;
    if (state.isEmpty) {
      if (state.error != null) {
        return ErrorState(error: state.error!, onRetry: _restart);
      }
      if (state.loadingMore || state.page == 0) {
        return const Center(child: CircularProgressIndicator());
      }
      return EmptyState(
        title: 'No matching ${widget.noun}',
        message: _search.text.isEmpty
            ? 'There is no active ${widget.noun} yet. Create one first, then '
                  'come back.'
            : 'Nothing matches "${_search.text}".',
      );
    }
    return ListView.builder(
      controller: _scroll,
      itemCount: state.items.length + (state.hasMore ? 1 : 0),
      itemBuilder: (context, index) {
        if (index == state.items.length) {
          return Padding(
            padding: const EdgeInsets.all(16),
            child: Center(
              child: state.error != null
                  ? TextButton(
                      onPressed: _fetch,
                      child: const Text('Could not load more. Try again'),
                    )
                  : TextButton(
                      onPressed: state.loadingMore ? null : _more,
                      child: Text(state.loadingMore ? 'Loading…' : 'Load more'),
                    ),
            ),
          );
        }
        final row = state.items[index];
        return ListTile(
          title: Text(row.name),
          subtitle: row.detail.isEmpty ? null : Text(row.detail),
          onTap: () => Navigator.pop(context, row),
        );
      },
    );
  }
}
