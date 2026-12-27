import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/paged_controller.dart';
import '../common/paged_query.dart';
import 'master_models.dart';

class MasterRepository {
  const MasterRepository(this._client);

  final ApiClient _client;

  Future<ApiPage<MasterRecord>> list(
    MasterKind kind,
    ListQuery query,
    int page,
  ) => _client.page<MasterRecord>(
    '/${kind.path}',
    (json) => parseMaster(kind, json),
    query: query.toParams(page),
  );

  Future<MasterRecord> get(MasterKind kind, String id) async =>
      parseMaster(kind, await _client.record('/${kind.path}/$id'));

  Future<MasterRecord> create(
    MasterKind kind,
    Map<String, dynamic> body,
  ) async => parseMaster(
    kind,
    (await _client.post('/${kind.path}', body: body))['data']
        as Map<String, dynamic>,
  );

  Future<MasterRecord> update(
    MasterKind kind,
    String id,
    Map<String, dynamic> body,
  ) async => parseMaster(
    kind,
    (await _client.patch('/${kind.path}/$id', body: body))['data']
        as Map<String, dynamic>,
  );

  /// Activate or deactivate. Carries the revision for the same optimistic
  /// concurrency check as a full update.
  Future<MasterRecord> setStatus(
    MasterKind kind,
    String id, {
    required bool isActive,
    required int revision,
  }) async => parseMaster(
    kind,
    (await _client.patch(
          '/${kind.path}/$id/status',
          body: {'isActive': isActive, 'revision': revision},
        ))['data']
        as Map<String, dynamic>,
  );
}

final masterRepositoryProvider = Provider<MasterRepository>(
  (ref) => MasterRepository(ref.watch(accountClientProvider).client),
);

/// Current filters per entity, kept separate so switching screens does not
/// clobber another list's search.
final masterQueryProvider =
    NotifierProvider.family<MasterQueryController, ListQuery, MasterKind>(
      MasterQueryController.new,
    );

class MasterQueryController extends Notifier<ListQuery> {
  MasterQueryController(this.kind);

  final MasterKind kind;

  @override
  ListQuery build() {
    ref.watch(accountProvider);
    return const ListQuery();
  }

  void update(ListQuery query) => state = query;
}

/// Paginated records for one entity, re-fetching when its filters change.
final masterListProvider =
    AsyncNotifierProvider.family<
      MasterListController,
      PagedState<MasterRecord>,
      MasterKind
    >(MasterListController.new);

class MasterListController extends PagedController<MasterRecord> {
  MasterListController(this.kind);

  final MasterKind kind;

  @override
  void watchInputs() {
    ref.watch(masterRepositoryProvider);
    ref.watch(masterQueryProvider(kind));
  }

  @override
  Future<ApiPage<MasterRecord>> fetch(int page) => ref
      .read(masterRepositoryProvider)
      .list(kind, ref.read(masterQueryProvider(kind)), page);
}

/// A single record, used by the detail screen.
final masterRecordProvider =
    FutureProvider.family<MasterRecord, (MasterKind, String)>(
      (ref, key) => ref.watch(masterRepositoryProvider).get(key.$1, key.$2),
    );
