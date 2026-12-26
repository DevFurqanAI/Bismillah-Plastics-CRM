import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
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

  /// Creating an account moves money (its opening balance), so it carries an
  /// idempotency key. Employees and categories do not.
  Future<RegisterRecord> create(
    RegisterKind kind,
    Map<String, dynamic> body, {
    String? requestId,
  }) async {
    final payload = {
      ...body,
      if (kind == RegisterKind.accounts)
        'requestId': requestId ?? const Uuid().v4(),
    };
    final response = await _client.post(
      '/erp/registers/${kind.path}',
      body: payload,
    );
    return parseRegister(kind, response['data'] as Map<String, dynamic>);
  }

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
  (ref) => RegisterRepository(ref.watch(apiClientProvider)),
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
  ListQuery build() => const ListQuery();

  void update(ListQuery query) => state = query;
}

final registerListProvider =
    AsyncNotifierProvider.family<
      RegisterListController,
      PagedState<RegisterRecord>,
      RegisterKind
    >(RegisterListController.new);

class RegisterListController extends AsyncNotifier<PagedState<RegisterRecord>> {
  RegisterListController(this.kind);

  final RegisterKind kind;

  @override
  Future<PagedState<RegisterRecord>> build() async {
    final query = ref.watch(registerQueryProvider(kind));
    final first = await ref
        .read(registerRepositoryProvider)
        .list(kind, query, 1);
    return const PagedState<RegisterRecord>().append(first);
  }

  Future<void> refresh() async {
    state = await AsyncValue.guard(() async {
      final query = ref.read(registerQueryProvider(kind));
      final first = await ref
          .read(registerRepositoryProvider)
          .list(kind, query, 1);
      return const PagedState<RegisterRecord>().append(first);
    });
  }

  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || current.loadingMore || !current.hasMore) return;

    state = AsyncData(current.copyWith(loadingMore: true, clearError: true));
    try {
      final query = ref.read(registerQueryProvider(kind));
      final next = await ref
          .read(registerRepositoryProvider)
          .list(kind, query, current.page + 1);
      state = AsyncData(current.append(next));
    } catch (error) {
      state = AsyncData(current.copyWith(loadingMore: false, error: error));
    }
  }
}

/// Active accounts, for the payment-account pickers on transaction forms.
final activeAccountsProvider = FutureProvider<List<PaymentAccount>>((
  ref,
) async {
  final page = await ref
      .read(registerRepositoryProvider)
      .list(
        RegisterKind.accounts,
        const ListQuery(status: 'active', pageSize: 100),
        1,
      );
  return page.data.whereType<PaymentAccount>().toList();
});

/// Active expense categories, for the expense form.
final activeCategoriesProvider = FutureProvider<List<ExpenseCategory>>((
  ref,
) async {
  final page = await ref
      .read(registerRepositoryProvider)
      .list(
        RegisterKind.expenseCategories,
        const ListQuery(status: 'active', pageSize: 100),
        1,
      );
  return page.data.whereType<ExpenseCategory>().toList();
});

/// Active employees, for the optional employee link on production records.
final activeEmployeesProvider = FutureProvider<List<Employee>>((ref) async {
  final page = await ref
      .read(registerRepositoryProvider)
      .list(
        RegisterKind.employees,
        const ListQuery(status: 'active', pageSize: 100),
        1,
      );
  return page.data.whereType<Employee>().toList();
});
