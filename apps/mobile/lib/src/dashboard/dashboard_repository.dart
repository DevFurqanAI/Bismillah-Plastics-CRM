import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/auth_controller.dart';
import '../common/business_date.dart';
import 'dashboard_models.dart';

class DashboardRepository {
  const DashboardRepository(this._client);

  final ApiClient _client;

  Future<DashboardSummary> summary(DateRange range) async {
    final body = await _client.record(
      '/erp/reports/summary',
      query: {'from': range.from, 'to': range.to},
    );
    return DashboardSummary.fromJson(body);
  }
}

final dashboardRepositoryProvider = Provider<DashboardRepository>(
  (ref) => DashboardRepository(ref.watch(accountClientProvider).client),
);

/// The range the dashboard is showing. Presets are resolved client-side
/// because the server takes explicit from/to dates only.
final dashboardPresetProvider = NotifierProvider<DashboardPreset, DatePreset>(
  DashboardPreset.new,
);

class DashboardPreset extends Notifier<DatePreset> {
  @override
  DatePreset build() => DatePreset.thisMonth;

  void select(DatePreset preset) => state = preset;
}

/// The summary for the selected range. Re-fetches when the preset changes.
final dashboardSummaryProvider =
    AsyncNotifierProvider<DashboardController, DashboardSummary>(
      DashboardController.new,
    );

class DashboardController extends AsyncNotifier<DashboardSummary> {
  @override
  Future<DashboardSummary> build() {
    final preset = ref.watch(dashboardPresetProvider);
    return ref
        .watch(dashboardRepositoryProvider)
        .summary(BusinessDate.rangeFor(preset));
  }

  /// Pull to refresh. Keeps the previous figures on screen while reloading
  /// rather than flashing a spinner over good data.
  Future<void> refresh() async {
    final preset = ref.read(dashboardPresetProvider);
    state = await AsyncValue.guard(
      () => ref
          .read(dashboardRepositoryProvider)
          .summary(BusinessDate.rangeFor(preset)),
    );
  }
}
