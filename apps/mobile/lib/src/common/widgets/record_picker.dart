import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../masters/master_models.dart';
import '../../masters/master_repository.dart';
import '../paged_query.dart';
import 'async_view.dart';

/// A chosen master record: just the id and the name to display.
class PickedRecord {
  const PickedRecord(this.id, this.name);

  final String id;
  final String name;
}

/// Tap-to-open field for choosing a customer, supplier or product.
///
/// These lists can be long, so selection goes through a searchable sheet that
/// queries the server rather than loading everything into a dropdown.
class RecordPickerField extends StatelessWidget {
  const RecordPickerField({
    super.key,
    required this.kind,
    required this.label,
    required this.value,
    required this.onChanged,
    this.enabled = true,
    this.errorText,
  });

  final MasterKind kind;
  final String label;
  final PickedRecord? value;
  final ValueChanged<PickedRecord?> onChanged;
  final bool enabled;
  final String? errorText;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: InkWell(
        onTap: enabled
            ? () async {
                final picked = await showModalBottomSheet<PickedRecord>(
                  context: context,
                  isScrollControlled: true,
                  showDragHandle: true,
                  builder: (_) => _PickerSheet(kind: kind),
                );
                if (picked != null) onChanged(picked);
              }
            : null,
        child: InputDecorator(
          decoration: InputDecoration(
            labelText: '$label *',
            border: const OutlineInputBorder(),
            errorText: errorText,
            suffixIcon: const Icon(Icons.search),
          ),
          child: Text(
            value?.name ?? 'Select ${kind.singular.toLowerCase()}',
            style: value == null
                ? TextStyle(color: theme.colorScheme.onSurfaceVariant)
                : null,
            overflow: TextOverflow.ellipsis,
          ),
        ),
      ),
    );
  }
}

class _PickerSheet extends ConsumerStatefulWidget {
  const _PickerSheet({required this.kind});

  final MasterKind kind;

  @override
  ConsumerState<_PickerSheet> createState() => _PickerSheetState();
}

class _PickerSheetState extends ConsumerState<_PickerSheet> {
  final _search = TextEditingController();
  late Future<List<PickedRecord>> _results;

  @override
  void initState() {
    super.initState();
    _results = _load('');
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  /// Only active records can be used on a new document; the server rejects
  /// inactive ones with 409 INACTIVE_RECORD.
  Future<List<PickedRecord>> _load(String search) async {
    final page = await ref
        .read(masterRepositoryProvider)
        .list(
          widget.kind,
          ListQuery(search: search, status: 'active', pageSize: 50),
          1,
        );
    return page.data.map((row) => PickedRecord(row.id, row.name)).toList();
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
                  hintText: 'Search ${widget.kind.plural.toLowerCase()}…',
                  prefixIcon: const Icon(Icons.search),
                  border: const OutlineInputBorder(),
                  isDense: true,
                ),
                onSubmitted: (value) =>
                    setState(() => _results = _load(value.trim())),
              ),
            ),
            Expanded(
              child: FutureBuilder<List<PickedRecord>>(
                future: _results,
                builder: (context, snapshot) {
                  if (snapshot.connectionState == ConnectionState.waiting) {
                    return const Center(child: CircularProgressIndicator());
                  }
                  if (snapshot.hasError) {
                    return ErrorState(
                      error: snapshot.error!,
                      onRetry: () =>
                          setState(() => _results = _load(_search.text.trim())),
                    );
                  }
                  final items = snapshot.data ?? const <PickedRecord>[];
                  if (items.isEmpty) {
                    return EmptyState(
                      title: 'No active ${widget.kind.plural.toLowerCase()}',
                      message: _search.text.isEmpty
                          ? 'Create one first, then come back.'
                          : 'Nothing matches "${_search.text}".',
                    );
                  }
                  return ListView.builder(
                    itemCount: items.length,
                    itemBuilder: (context, index) => ListTile(
                      title: Text(items[index].name),
                      onTap: () => Navigator.pop(context, items[index]),
                    ),
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}
