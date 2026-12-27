import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/paged_controller.dart';
import '../common/paged_query.dart';
import 'register_models.dart';

class RegisterRepository {
  const RegisterRepository(this._client);

  final ApiClient _client;

  Future<ApiPage<RegisterRecord>> list(
    RegisterKind kind,
    ListQuery query,
    int page,
  ) => _client.page<RegisterRecord>(
    '/erp/registers/${kind.path}',
    (json) => parseRegister(kind, json),
    query: query.toParams(page, allow: ListQuery.registers),
  );

  Future<RegisterRecord> get(RegisterKind kind, String id) async =>
      parseRegister(
        kind,
        await _client.record('/erp/registers/${kind.path}/$id'),
      );

  /// Employees and expense categories only. Creating an account records an
  /// opening balance, so that goes through the submission journal instead.
  Future<void> create(RegisterKind kind, Map<String, dynamic> body) =>
      _client.post('/erp/registers/${kind.path}', body: body);

  Future<RegisterRecord> update(
    RegisterKind kind,
    String id,
    Map<String, dynamic> body,
  ) async {
    final response = await _client.patch(
      '/erp/registers/${kind.path}/$id',
      body: body,
    );
    return parseRegister(kind, response['data'] as Map<String, dynamic>);
  }
}

final registerRepositoryProvider = Provider<RegisterRepository>(
  (ref) => RegisterRepository(ref.watch(accountClientProvider).client),
);

final registerQueryProvider =
    NotifierProvider.family<RegisterQueryController, ListQuery, RegisterKind>(
      RegisterQueryController.new,
    );

class RegisterQueryController extends Notifier<ListQuery> {
  RegisterQueryController(this.kind);

  final RegisterKind kind;

  // Active-only, matching the master lists and the web workspace. Registers
  // used to default to 'all' on both clients, so the same account could be
  // present in one list and absent from another for no visible reason.
  @override
  ListQuery build() {
    ref.watch(accountProvider);
    return const ListQuery();
  }

  void update(ListQuery query) => state = query;
}

final registerListProvider =
    AsyncNotifierProvider.family<
      RegisterListController,
      PagedState<RegisterRecord>,
      RegisterKind
    >(RegisterListController.new);

class RegisterListController extends PagedController<RegisterRecord> {
  RegisterListController(this.kind);

  final RegisterKind kind;

  @override
  void watchInputs() {
    ref.watch(registerRepositoryProvider);
    ref.watch(registerQueryProvider(kind));
  }

  @override
  Future<ApiPage<RegisterRecord>> fetch(int page) => ref
      .read(registerRepositoryProvider)
      .list(kind, ref.read(registerQueryProvider(kind)), page);
}
