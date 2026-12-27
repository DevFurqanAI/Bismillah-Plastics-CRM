import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import 'paged_query.dart';

/// An infinite list that only ever shows rows for its current filters.
///
/// Requests overlap: a page can still be loading when the search changes or
/// the list is refreshed. Each load is stamped, and a reply whose stamp is out
/// of date is dropped rather than appended to a list it does not belong to.
abstract class PagedController<T> extends AsyncNotifier<PagedState<T>> {
  int _generation = 0;

  /// Watch everything that identifies the list: filters and repository.
  @protected
  void watchInputs();

  /// Load one page for the current inputs, using `ref.read`.
  @protected
  Future<ApiPage<T>> fetch(int page);

  @override
  Future<PagedState<T>> build() async {
    _generation++;
    watchInputs();
    return PagedState<T>().append(await fetch(1));
  }

  Future<void> refresh() async {
    final mine = ++_generation;
    final next = await AsyncValue.guard(
      () async => PagedState<T>().append(await fetch(1)),
    );
    if (ref.mounted && mine == _generation) state = next;
  }

  /// Appends the next page, leaving loaded rows in place if it fails.
  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || current.loadingMore || !current.hasMore) return;
    final mine = _generation;
    state = AsyncData(current.copyWith(loadingMore: true, clearError: true));
    PagedState<T> next;
    try {
      next = current.append(await fetch(current.page + 1));
    } on Object catch (error) {
      next = current.copyWith(loadingMore: false, error: error);
    }
    if (ref.mounted && mine == _generation) state = AsyncData(next);
  }
}
