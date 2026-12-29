import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../auth/auth_controller.dart';
import 'brand.dart';
import 'submission_ui.dart';

/// One navigable destination, gated on a permission the server enforces.
class NavItem {
  const NavItem(this.label, this.route, this.icon, this.permission);

  final String label;
  final String route;
  final IconData icon;

  /// Hiding an item is a convenience only; the API returns 403 regardless.
  final String permission;
}

class NavGroup {
  const NavGroup(this.title, this.items);

  final String title;
  final List<NavItem> items;
}

/// Mirrors the web workspace's sidebar exactly — same groups, same order, same
/// labels and the same permission on each entry (apps/web/src/app/navigation.ts).
/// Expense categories and customer prices are reached from their parent screen
/// there, so they are not repeated here.
const navGroups = <NavGroup>[
  NavGroup('Overview', [
    NavItem('Dashboard', '/', Icons.dashboard_outlined, 'erp.read'),
  ]),
  NavGroup('Sales', [
    NavItem('Customers', '/customers', Icons.people_outline, 'customers.read'),
    NavItem('Invoices', '/invoices', Icons.receipt_outlined, 'sales.read'),
    NavItem(
      'Customer payments',
      '/transactions/CUSTOMER_PAYMENT',
      Icons.payments_outlined,
      'erp.read',
    ),
    NavItem(
      'Customer ledgers',
      '/ledgers/customers',
      Icons.menu_book_outlined,
      'erp.read',
    ),
  ]),
  NavGroup('Purchases', [
    NavItem(
      'Suppliers',
      '/suppliers',
      Icons.local_shipping_outlined,
      'suppliers.read',
    ),
    NavItem(
      'Purchase bills',
      '/transactions/PURCHASE',
      Icons.inventory_outlined,
      'erp.read',
    ),
    NavItem(
      'Supplier payments',
      '/transactions/SUPPLIER_PAYMENT',
      Icons.price_check_outlined,
      'erp.read',
    ),
    NavItem(
      'Supplier ledgers',
      '/ledgers/suppliers',
      Icons.menu_book_outlined,
      'erp.read',
    ),
  ]),
  NavGroup('Operations', [
    NavItem('Products', '/products', Icons.category_outlined, 'products.read'),
    NavItem('Materials', '/materials', Icons.layers_outlined, 'products.read'),
    NavItem('Inventory', '/inventory', Icons.warehouse_outlined, 'stock.read'),
    NavItem(
      'Production',
      '/transactions/PRODUCTION',
      Icons.precision_manufacturing_outlined,
      'erp.read',
    ),
    NavItem(
      'Employees',
      '/registers/employees',
      Icons.badge_outlined,
      'erp.read',
    ),
  ]),
  NavGroup('Finance', [
    NavItem(
      'Accounts',
      '/registers/accounts',
      Icons.account_balance_outlined,
      'erp.read',
    ),
    NavItem(
      'Expenses',
      '/transactions/EXPENSE',
      Icons.receipt_long_outlined,
      'erp.read',
    ),
    NavItem(
      'Transfers',
      '/transactions/TRANSFER',
      Icons.swap_horiz,
      'erp.read',
    ),
  ]),
  NavGroup('Analytics', [
    NavItem('Reports', '/reports', Icons.insights_outlined, 'erp.read'),
    NavItem('Profit & loss', '/profit-loss', Icons.trending_up, 'erp.read'),
  ]),
  NavGroup('System', [
    NavItem('Settings', '/settings', Icons.settings_outlined, 'erp.read'),
    NavItem(
      'Administration',
      '/administration',
      Icons.admin_panel_settings_outlined,
      'users.read',
    ),
  ]),
];

/// The web's `roleLabel`. Raw enum values must not reach the UI.
String roleLabel(String role) => switch (role) {
  'SUPER_ADMIN' => 'Super Admin',
  'OWNER' => 'Owner',
  _ => 'Unknown role',
};

/// Scaffold with the navigation drawer. Screens supply their own title,
/// actions and body.
class AppShell extends ConsumerWidget {
  const AppShell({
    super.key,
    required this.title,
    required this.body,
    this.actions,
    this.floatingActionButton,
    this.subtitle,
  });

  final String title;
  final String? subtitle;
  final Widget body;
  final List<Widget>? actions;
  final Widget? floatingActionButton;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      appBar: AppBar(
        title: subtitle == null
            ? Text(title)
            : Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(title, style: const TextStyle(fontSize: 18)),
                  Text(
                    subtitle!,
                    style: TextStyle(
                      fontSize: 12,
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
        actions: actions,
      ),
      drawer: const _AppDrawer(),
      // Android only sends Back to an app that has asked for it, and Flutter does
      // not ask when a drawer opens: Back would leave the app with the menu open.
      // The navigator above corrects a false when the screen itself needs Back.
      onDrawerChanged: (open) =>
          NavigationNotification(canHandlePop: open).dispatch(context),
      body: Column(
        children: [
          const UnconfirmedBanner(),
          Expanded(child: body),
        ],
      ),
      floatingActionButton: floatingActionButton,
    );
  }
}

class _AppDrawer extends ConsumerWidget {
  const _AppDrawer();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final identity = auth is AuthSignedIn ? auth.identity : null;
    final permissions = ref.watch(permissionsProvider);
    final current = GoRouterState.of(context).matchedLocation;
    final theme = Theme.of(context);

    return Drawer(
      child: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 20, 16, 12),
              child: Row(
                children: [
                  const BrandEmblem(size: 44),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Bismillah Plastics',
                          style: TextStyle(fontWeight: FontWeight.w600),
                        ),
                        if (identity != null)
                          Text(
                            '${identity.displayName} · '
                            '${roleLabel(identity.role)}',
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: theme.colorScheme.onSurfaceVariant,
                            ),
                            overflow: TextOverflow.ellipsis,
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.symmetric(vertical: 8),
                children: [
                  for (final group in navGroups)
                    ..._buildGroup(context, group, permissions, current),
                ],
              ),
            ),
            const Divider(height: 1),
            ListTile(
              leading: const Icon(Icons.logout),
              title: const Text('Sign out'),
              onTap: () async {
                Navigator.pop(context);
                await ref.read(authControllerProvider.notifier).signOut();
              },
            ),
          ],
        ),
      ),
    );
  }

  List<Widget> _buildGroup(
    BuildContext context,
    NavGroup group,
    Set<String> permissions,
    String current,
  ) {
    final visible = group.items
        .where((item) => permissions.contains(item.permission))
        .toList();
    if (visible.isEmpty) return const [];

    final theme = Theme.of(context);
    return [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
        child: Text(
          group.title.toUpperCase(),
          style: theme.textTheme.labelSmall?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
            letterSpacing: 1,
          ),
        ),
      ),
      for (final item in visible)
        ListTile(
          dense: true,
          leading: Icon(item.icon, size: 20),
          title: Text(item.label),
          selected: current == item.route,
          selectedTileColor: theme.colorScheme.secondaryContainer.withValues(
            alpha: 0.5,
          ),
          onTap: () {
            Navigator.pop(context);
            if (current != item.route) context.go(item.route);
          },
        ),
    ];
  }
}
