import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/business_date.dart';
import '../common/paged_controller.dart';
import '../common/paged_query.dart';
import '../common/widgets/list_filters.dart';
import 'material_models.dart';

final _classes = {
  for (final kind in MaterialClass.values) kind.wire: kind.label,
};

final materialFilters = ListFilters(
  sorts: SortOption.masters,
  choices: {
    'classification': ('Classification', _classes),
    'stock': ('Stock', const {'low': 'Low stock'}),
  },
);

/// Always in name order, so there is nothing to sort by.
final materialReportFilters = ListFilters(
  sorts: const [],
  dates: true,
  choices: {'classification': ('Classification', _classes)},
);

class MaterialRepository {
  const MaterialRepository(this._client);

  final ApiClient _client;

  Future<ApiPage<StockMaterial>> list(ListQuery query, int page) =>
      _client.page<StockMaterial>(
        '/materials',
        StockMaterial.fromJson,
        query: query.toParams(page),
      );

  Future<StockMaterial> get(String id) async =>
      StockMaterial.fromJson(await _client.record('/materials/$id'));

  Future<void> update(String id, Map<String, dynamic> body) =>
      _client.patch('/materials/$id', body: body);

  Future<void> setStatus(StockMaterial material) => _client.patch(
    '/materials/${material.id}/status',
    body: {'isActive': !material.isActive, 'revision': material.revision},
  );

  Future<ApiPage<MaterialMovement>> movements(
    String id,
    int page,
    DateRange? range,
  ) => _client.page<MaterialMovement>(
    '/materials/$id/movements',
    MaterialMovement.fromJson,
    query: {
      'page': '$page',
      'pageSize': '20',
      if (range != null) ...{'from': range.from, 'to': range.to},
    },
  );

  Future<ApiPage<MaterialReportRow>> report(ListQuery query, int page) =>
      _client.page<MaterialReportRow>(
        '/materials/report',
        MaterialReportRow.fromJson,
        query: query.toParams(page, allow: ListQuery.materialReport),
      );
}

final materialRepositoryProvider = Provider<MaterialRepository>(
  (ref) => MaterialRepository(ref.watch(accountClientProvider).client),
);

class MaterialQueryController extends Notifier<ListQuery> {
  @override
  ListQuery build() {
    ref.watch(accountProvider);
    return const ListQuery();
  }

  void update(ListQuery query) => state = query;
}

final materialQueryProvider =
    NotifierProvider<MaterialQueryController, ListQuery>(
      MaterialQueryController.new,
    );
final materialReportQueryProvider =
    NotifierProvider<MaterialQueryController, ListQuery>(
      MaterialQueryController.new,
    );

final materialListProvider =
    AsyncNotifierProvider<MaterialListController, PagedState<StockMaterial>>(
      MaterialListController.new,
    );

class MaterialListController extends PagedController<StockMaterial> {
  @override
  void watchInputs() {
    ref.watch(materialRepositoryProvider);
    ref.watch(materialQueryProvider);
  }

  @override
  Future<ApiPage<StockMaterial>> fetch(int page) => ref
      .read(materialRepositoryProvider)
      .list(ref.read(materialQueryProvider), page);
}

final materialReportProvider =
    AsyncNotifierProvider<
      MaterialReportController,
      PagedState<MaterialReportRow>
    >(MaterialReportController.new);

class MaterialReportController extends PagedController<MaterialReportRow> {
  @override
  void watchInputs() {
    ref.watch(materialRepositoryProvider);
    ref.watch(materialReportQueryProvider);
  }

  @override
  Future<ApiPage<MaterialReportRow>> fetch(int page) => ref
      .read(materialRepositoryProvider)
      .report(ref.read(materialReportQueryProvider), page);
}

final materialProvider = FutureProvider.family<StockMaterial, String>(
  (ref, id) => ref.watch(materialRepositoryProvider).get(id),
);

final materialPeriodProvider =
    NotifierProvider.family<MaterialPeriodController, Period?, String>(
      MaterialPeriodController.new,
    );

class MaterialPeriodController extends Notifier<Period?> {
  MaterialPeriodController(this.materialId);

  final String materialId;

  @override
  Period? build() => null;

  void select(Period? period) => state = period;
}

final materialMovementsProvider =
    AsyncNotifierProvider.family<
      MaterialMovementsController,
      PagedState<MaterialMovement>,
      String
    >(MaterialMovementsController.new);

class MaterialMovementsController extends PagedController<MaterialMovement> {
  MaterialMovementsController(this.materialId);

  final String materialId;

  @override
  void watchInputs() {
    ref.watch(materialRepositoryProvider);
    ref.watch(materialPeriodProvider(materialId));
  }

  @override
  Future<ApiPage<MaterialMovement>> fetch(int page) => ref
      .read(materialRepositoryProvider)
      .movements(
        materialId,
        page,
        ref.read(materialPeriodProvider(materialId))?.range,
      );
}
