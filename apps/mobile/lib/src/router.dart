import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'auth/auth_controller.dart';
import 'auth/screens/account_security_screen.dart';
import 'auth/screens/login_screen.dart';
import 'auth/screens/mfa_screen.dart';
import 'auth/screens/splash_screen.dart';
import 'common/screens/not_found_screen.dart';
import 'common/widgets/submission_ui.dart';
import 'dashboard/screens/dashboard_screen.dart';
import 'masters/master_models.dart';
import 'masters/screens/master_detail_screen.dart';
import 'masters/screens/master_form_screen.dart';
import 'masters/screens/master_list_screen.dart';
import 'materials/material_screens.dart';
import 'administration/administration_screen.dart';
import 'registers/register_models.dart';
import 'registers/screens/register_list_screen.dart';
import 'reports/profit_loss_screen.dart';
import 'reports/reports_screen.dart';
import 'sales/sales_repository.dart';
import 'sales/screens/customer_prices_screen.dart';
import 'sales/screens/inventory_screen.dart';
import 'sales/screens/invoice_detail_screen.dart';
import 'sales/screens/invoice_form_screen.dart';
import 'sales/screens/invoice_list_screen.dart';
import 'sales/screens/ledger_index_screen.dart';
import 'sales/screens/ledger_screen.dart';
import 'sales/screens/opening_stock_screen.dart';
import 'sales/screens/receipt_screens.dart';
import 'settings/settings_screen.dart';
import 'transactions/screens/transaction_detail_screen.dart';
import 'transactions/screens/transaction_list_screen.dart';
import 'transactions/settlement_widgets.dart';
import 'transactions/transaction_models.dart';

final routerProvider = Provider<GoRouter>((ref) {
  // Rebuilding the router on every auth change would drop navigation state, so
  // the redirect reads the current state and a Listenable pokes it instead.
  final refresh = _AuthRefresh(ref);
  ref.onDispose(refresh.dispose);

  return GoRouter(
    initialLocation: '/',
    refreshListenable: refresh,
    errorBuilder: (context, state) =>
        NotFoundScreen(location: state.uri.toString()),
    redirect: (context, routerState) {
      final auth = ref.read(authControllerProvider);
      final location = routerState.matchedLocation;

      return switch (auth) {
        AuthRestoring() ||
        AuthUnconfirmed() => location == '/splash' ? null : '/splash',
        AuthSignedOut() => location == '/login' ? null : '/login',
        AuthAwaitingMfa() => location == '/mfa' ? null : '/mfa',
        AuthSignedIn(:final identity) when identity.mustChangePassword =>
          location == '/choose-password' ? null : '/choose-password',
        // Bounce away from the auth screens once signed in, but leave any
        // deeper in-app route alone.
        AuthSignedIn() =>
          const {
                '/splash',
                '/login',
                '/mfa',
                '/choose-password',
              }.contains(location)
              ? '/'
              : null,
      };
    },
    routes: [
      GoRoute(
        path: '/splash',
        builder: (context, state) => const SplashScreen(),
      ),
      GoRoute(path: '/login', builder: (context, state) => const LoginScreen()),
      GoRoute(path: '/mfa', builder: (context, state) => const MfaScreen()),
      GoRoute(
        path: '/choose-password',
        builder: (context, state) => const ChangePasswordScreen(forced: true),
      ),
      GoRoute(
        path: '/unconfirmed',
        builder: (context, state) => const UnconfirmedScreen(),
      ),
      GoRoute(
        path: '/receipts',
        builder: (context, state) => const ReceiptListScreen(),
        routes: [
          GoRoute(
            path: ':id',
            builder: (context, state) =>
                ReceiptDetailScreen(id: state.pathParameters['id']!),
          ),
        ],
      ),
      GoRoute(
        path: '/customer-prices/:id',
        builder: (context, state) =>
            CustomerPricesScreen(customerId: state.pathParameters['id']!),
      ),
      GoRoute(path: '/', builder: (context, state) => const DashboardScreen()),
      // Products, customers and suppliers share one implementation.
      for (final kind in MasterKind.values) ...[
        GoRoute(
          path: '/${kind.path}',
          builder: (context, state) => MasterListScreen(kind: kind),
          routes: [
            GoRoute(
              path: 'new',
              builder: (context, state) => MasterFormScreen(kind: kind),
            ),
            GoRoute(
              path: ':id',
              builder: (context, state) => MasterDetailScreen(
                kind: kind,
                id: state.pathParameters['id']!,
              ),
            ),
          ],
        ),
      ],
      // Accounts, employees and expense categories likewise share one screen.
      for (final kind in RegisterKind.values)
        GoRoute(
          path: '/registers/${kind.path}',
          builder: (context, state) => RegisterListScreen(kind: kind),
        ),
      // Every transaction kind shares one list and one detail screen.
      // The detail route is registered before the kind route so the literal
      // "detail" segment is not mistaken for a kind.
      GoRoute(
        path: '/transactions/detail/:id',
        builder: (context, state) =>
            TransactionDetailScreen(id: state.pathParameters['id']!),
      ),
      GoRoute(
        path: '/invoices',
        builder: (context, state) => const InvoiceListScreen(),
        routes: [
          GoRoute(
            path: 'new',
            builder: (context, state) => const InvoiceFormScreen(),
          ),
          GoRoute(
            path: ':id',
            builder: (context, state) =>
                InvoiceDetailScreen(id: state.pathParameters['id']!),
          ),
        ],
      ),
      GoRoute(
        path: '/materials',
        builder: (context, state) => const MaterialListScreen(),
        routes: [
          GoRoute(
            path: 'new',
            builder: (context, state) => const MaterialFormScreen(),
          ),
          GoRoute(
            path: 'opening',
            builder: (context, state) => const MaterialOpeningScreen(),
          ),
          GoRoute(
            path: 'report',
            builder: (context, state) => const MaterialReportScreen(),
          ),
          GoRoute(
            path: ':id',
            builder: (context, state) =>
                MaterialDetailScreen(id: state.pathParameters['id']!),
          ),
        ],
      ),
      GoRoute(
        path: '/inventory',
        builder: (context, state) => const InventoryScreen(),
        routes: [
          GoRoute(
            path: 'opening',
            builder: (context, state) => const OpeningStockScreen(),
          ),
        ],
      ),
      GoRoute(
        path: '/reports',
        builder: (context, state) => const ReportsScreen(),
      ),
      GoRoute(
        path: '/profit-loss',
        builder: (context, state) => const ProfitLossScreen(),
      ),
      // Pick a party, then read their ledger — as the web workspace does.
      for (final scope in [LedgerScope.customers, LedgerScope.suppliers])
        GoRoute(
          path: '/ledgers/${scope.path}',
          builder: (context, state) => LedgerIndexScreen(scope: scope),
        ),
      GoRoute(
        path: '/settings',
        builder: (context, state) => const SettingsScreen(),
        onExit: (context, state) => confirmLeavingSettings(context),
      ),
      GoRoute(
        path: '/administration',
        builder: (context, state) => const AdministrationScreen(),
      ),
      // Customer, supplier and account ledgers share one screen.
      GoRoute(
        path: '/ledgers/:scope/:id',
        builder: (context, state) {
          final path = state.pathParameters['scope'] ?? '';
          final scope = LedgerScope.values
              .where((value) => value.path == path)
              .firstOrNull;
          return scope == null
              ? NotFoundScreen(location: state.uri.toString())
              : LedgerScreen(scope: scope, id: state.pathParameters['id']!);
        },
      ),
      GoRoute(
        path: '/open-items/:scope/:id',
        builder: (context, state) => OpenCreditsScreen(
          scope: state.pathParameters['scope'] == 'suppliers'
              ? LedgerScope.suppliers
              : LedgerScope.customers,
          id: state.pathParameters['id']!,
        ),
      ),
      GoRoute(
        path: '/transactions/:kind',
        builder: (context, state) {
          final wire = state.pathParameters['kind'] ?? '';
          final match = TxKind.known.where((k) => k.wire == wire).firstOrNull;
          return match == null
              ? NotFoundScreen(location: state.uri.toString())
              : TransactionListScreen(kind: match);
        },
      ),
    ],
  );
});

/// Notifies go_router whenever the auth state changes.
class _AuthRefresh extends ChangeNotifier {
  _AuthRefresh(Ref ref) {
    _subscription = ref.listen<AuthState>(
      authControllerProvider,
      (previous, next) => notifyListeners(),
    );
  }

  late final ProviderSubscription<AuthState> _subscription;

  @override
  void dispose() {
    _subscription.close();
    super.dispose();
  }
}
