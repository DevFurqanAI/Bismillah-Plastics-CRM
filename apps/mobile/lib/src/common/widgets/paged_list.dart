import 'dart:async';

import 'package:flutter/material.dart';

import '../../api/api_exception.dart';
import '../paged_query.dart';
import 'async_view.dart';
import 'list_filters.dart';

/// Infinite-scrolling list over a [PagedState], with pull-to-refresh and a
/// footer that loads the next page as it scrolls into view.
class PagedListView<T> extends StatefulWidget {
  const PagedListView({
    super.key,
    required this.state,
    required this.itemBuilder,
    required this.onRefresh,
    required this.onLoadMore,
    this.emptyTitle = 'No records found',
    this.emptyMessage,
    this.emptyAction,
    this.filtered = false,
    this.header,
  });

  final PagedState<T> state;
  final Widget Function(BuildContext context, T item) itemBuilder;
  final Future<void> Function() onRefresh;
  final VoidCallback onLoadMore;
  final String emptyTitle;
  final String? emptyMessage;

  /// Offered only when the list is genuinely empty. Suggesting "create one"
  /// while a filter is hiding rows sends people to add a duplicate.
  final Widget? emptyAction;

  /// True when a search or status filter is narrowing the list, so an empty
  /// result can say "nothing matches" rather than "nothing exists yet".
  final bool filtered;
  final Widget? header;

  @override
  State<PagedListView<T>> createState() => _PagedListViewState<T>();
}

class _PagedListViewState<T> extends State<PagedListView<T>> {
  final _controller = ScrollController();

  @override
  void initState() {
    super.initState();
    _controller.addListener(_maybeLoadMore);
  }

  @override
  void dispose() {
    _controller.removeListener(_maybeLoadMore);
    _controller.dispose();
    super.dispose();
  }

  void _maybeLoadMore() {
    if (!_controller.hasClients) return;
    final state = widget.state;
    if (state.loadingMore || !state.hasMore || state.error != null) return;
    // Start fetching before the user reaches the very bottom.
    if (_controller.position.pixels >=
        _controller.position.maxScrollExtent - 400) {
      widget.onLoadMore();
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.state;
    final header = widget.header;

    if (state.isEmpty) {
      return RefreshIndicator(
        onRefresh: widget.onRefresh,
        child: Column(
          children: [
            ?header,
            Expanded(
              child: widget.filtered
                  ? const EmptyState(
                      icon: Icons.search_off,
                      title: 'No matching records',
                      message:
                          'No records match the current search or '
                          'filters. Clear them to see everything.',
                    )
                  : EmptyState(
                      title: widget.emptyTitle,
                      message: widget.emptyMessage,
                      action: widget.emptyAction,
                    ),
            ),
          ],
        ),
      );
    }

    // One slot each for the header and the footer.
    final headerCount = header != null ? 1 : 0;
    final footerCount = (state.hasMore || state.error != null) ? 1 : 0;

    return RefreshIndicator(
      onRefresh: widget.onRefresh,
      child: ListView.builder(
        controller: _controller,
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.only(bottom: 88),
        itemCount: headerCount + state.items.length + footerCount,
        itemBuilder: (context, index) {
          if (header != null && index == 0) return header;
          final itemIndex = index - headerCount;
          if (itemIndex < state.items.length) {
            return widget.itemBuilder(context, state.items[itemIndex]);
          }
          return _Footer(state: state, onRetry: widget.onLoadMore);
        },
      ),
    );
  }
}

class _Footer extends StatelessWidget {
  const _Footer({required this.state, required this.onRetry});

  final PagedState<dynamic> state;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    if (state.error != null) {
      final message = state.error is ApiException
          ? (state.error as ApiException).message
          : 'Could not load more records.';
      return Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          children: [
            Text(
              message,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall,
            ),
            const SizedBox(height: 8),
            FilledButton.tonal(onPressed: onRetry, child: const Text('Retry')),
          ],
        ),
      );
    }
    return const Padding(
      padding: EdgeInsets.symmetric(vertical: 24),
      child: Center(
        child: SizedBox(
          width: 22,
          height: 22,
          child: CircularProgressIndicator(strokeWidth: 2.5),
        ),
      ),
    );
  }
}

/// Search field plus a status filter, shared by the list screens.
class ListFilterBar extends StatefulWidget {
  const ListFilterBar({
    super.key,
    required this.query,
    required this.onChanged,
    this.searchHint = 'Search…',
    this.showStatusFilter = true,
    this.filters,
    this.total,
  });

  final ListQuery query;
  final ValueChanged<ListQuery> onChanged;
  final String searchHint;
  final bool showStatusFilter;

  /// What else the list can be narrowed or ordered by.
  final ListFilters? filters;
  final int? total;

  @override
  State<ListFilterBar> createState() => _ListFilterBarState();
}

class _ListFilterBarState extends State<ListFilterBar> {
  late final TextEditingController _search = TextEditingController(
    text: widget.query.search,
  );

  Timer? _debounce;

  void _apply() {
    _debounce?.cancel();
    final search = _search.text.trim();
    if (search == widget.query.search) return;
    widget.onChanged(widget.query.copyWith(search: search));
  }

  Future<void> _filter() async {
    final next = await askFilters(context, widget.filters!, widget.query);
    if (next != null && mounted) widget.onChanged(next);
  }

  Widget _filterRow(ThemeData theme) {
    final query = widget.query;
    final count = query.filterCount;
    return Wrap(
      spacing: 8,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        OutlinedButton.icon(
          onPressed: _filter,
          icon: const Icon(Icons.tune, size: 18),
          label: Text(count == 0 ? 'Filter and sort' : 'Filters ($count)'),
        ),
        if (query.period case final period?)
          InputChip(
            label: Text(period.label),
            deleteButtonTooltipMessage: 'Show all dates',
            onDeleted: () =>
                widget.onChanged(query.copyWith(period: () => null)),
          ),
        for (final MapEntry(:key, :value) in query.filters.entries)
          InputChip(
            label: Text(switch (key) {
              'minAmount' => 'From PKR ${value.label}',
              'maxAmount' => 'Up to PKR ${value.label}',
              _ => value.label,
            }, overflow: TextOverflow.ellipsis),
            deleteButtonTooltipMessage: 'Remove filter',
            onDeleted: () => widget.onChanged(
              query.copyWith(filters: {...query.filters}..remove(key)),
            ),
          ),
        if (!widget.showStatusFilter && widget.total != null)
          Text(
            '${widget.total} ${widget.total == 1 ? 'record' : 'records'}',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
      ],
    );
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          TextField(
            controller: _search,
            textInputAction: TextInputAction.search,
            decoration: InputDecoration(
              hintText: widget.searchHint,
              prefixIcon: const Icon(Icons.search),
              isDense: true,
              border: const OutlineInputBorder(),
              suffixIcon: _search.text.isEmpty
                  ? null
                  : IconButton(
                      icon: const Icon(Icons.clear),
                      onPressed: () {
                        _search.clear();
                        setState(() {});
                        _apply();
                      },
                    ),
            ),
            onChanged: (_) {
              setState(() {});
              // Once typing pauses, as in the pickers and on the web: a request
              // per character is wasteful on mobile data.
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 400), _apply);
            },
            onSubmitted: (_) => _apply(),
          ),
          if (widget.filters != null) ...[
            const SizedBox(height: 4),
            _filterRow(theme),
          ],
          if (widget.showStatusFilter) ...[
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: Wrap(
                    spacing: 8,
                    children: [
                      for (final option in const [
                        ('active', 'Active'),
                        ('inactive', 'Inactive'),
                        ('all', 'All'),
                      ])
                        ChoiceChip(
                          label: Text(option.$2),
                          visualDensity: VisualDensity.compact,
                          selected: widget.query.status == option.$1,
                          onSelected: (_) => widget.onChanged(
                            widget.query.copyWith(status: option.$1),
                          ),
                        ),
                    ],
                  ),
                ),
                if (widget.total != null)
                  Text(
                    '${widget.total} ${widget.total == 1 ? 'record' : 'records'}',
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
