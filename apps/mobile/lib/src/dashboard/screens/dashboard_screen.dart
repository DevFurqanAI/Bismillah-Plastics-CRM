import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../materials/material_models.dart';
import '../../api/api_exception.dart';
import '../../auth/auth_controller.dart';
import '../../common/business_date.dart';
import '../../common/money.dart';
import '../../common/widgets/app_shell.dart';
import '../../common/widgets/brand.dart';
import '../../common/widgets/period_chips.dart';
import '../../registers/register_models.dart';
import '../../sales/sales_repository.dart';
import '../../transactions/transaction_models.dart';
import '../dashboard_models.dart';
import '../dashboard_repository.dart';

class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final summary = ref.watch(dashboardSummaryProvider);
    final preset = ref.watch(dashboardPresetProvider);
    final identity = auth is AuthSignedIn ? auth.identity : null;

    return AppShell(
      title: 'Dashboard',
      subtitle: identity?.displayName,
      actions: [_SignOutButton()],
      body: RefreshIndicator(
        onRefresh: () => ref.read(dashboardSummaryProvider.notifier).refresh(),
        child: switch (summary) {
          AsyncData(:final value) => _DashboardBody(
            summary: value,
            preset: preset,
          ),
          AsyncError(:final error) => _ErrorBody(
            error: error,
            onRetry: () =>
                ref.read(dashboardSummaryProvider.notifier).refresh(),
          ),
          _ => const Center(child: CircularProgressIndicator()),
        },
      ),
    );
  }
}

class _SignOutButton extends ConsumerWidget {
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return IconButton(
      icon: const Icon(Icons.logout),
      tooltip: 'Sign out',
      onPressed: () async {
        final confirmed = await showDialog<bool>(
          context: context,
          builder: (dialogContext) => AlertDialog(
            title: const Text('Sign out?'),
            content: const Text(
              'You will need your password and an authenticator code to sign '
              'back in.',
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(dialogContext, true),
                child: const Text('Sign out'),
              ),
            ],
          ),
        );
        if (confirmed ?? false) {
          await ref.read(authControllerProvider.notifier).signOut();
        }
      },
    );
  }
}

class _DashboardBody extends ConsumerWidget {
  const _DashboardBody({required this.summary, required this.preset});

  final DashboardSummary summary;
  final Period preset;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final financial = summary.financial;
    final positions = summary.positions;

    return ListView(
      // Always scrollable so pull-to-refresh works even on a short page.
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
      children: [
        PeriodChips(
          value: preset,
          onChanged: (next) =>
              ref.read(dashboardPresetProvider.notifier).select(next!),
        ),
        const SizedBox(height: 16),

        if (summary.isEmpty)
          const _EmptyState()
        else ...[
          _SectionTitle('Performance', subtitle: _rangeLabel(preset)),
          _TileGrid(
            children: [
              _StatTile(
                label: 'Sales',
                value: Money.formatCompact(financial.sales),
                icon: Icons.trending_up,
                onTap: () => context.push('/invoices'),
              ),
              _StatTile(
                label: 'Purchases',
                value: Money.formatCompact(financial.purchases),
                icon: Icons.shopping_cart_outlined,
                onTap: () =>
                    context.push('/transactions/${TxKind.purchase.wire}'),
              ),
              _StatTile(
                label: 'Expenses',
                value: Money.formatCompact(financial.expenses),
                icon: Icons.receipt_long_outlined,
                onTap: () =>
                    context.push('/transactions/${TxKind.expense.wire}'),
              ),
              _StatTile(
                label: 'Net profit estimate',
                value: Money.formatCompact(financial.net),
                icon: Icons.account_balance_wallet_outlined,
                onTap: () => context.push('/profit-loss'),
                // Null means cost data is missing, not zero profit.
                muted: financial.net == null,
                tone: financial.net == null
                    ? _Tone.neutral
                    : (financial.net! < Decimal.zero
                          ? _Tone.negative
                          : _Tone.positive),
              ),
            ],
          ),

          if (financial.profitUnavailable) ...[
            const SizedBox(height: 8),
            _Advisory(
              financial.cogs == null
                  ? 'Profit cannot be calculated for this period because at '
                        'least one sold item has no recorded unit cost. Enter '
                        'cost prices to see gross and net profit.'
                  : 'Net profit cannot be calculated for this period because '
                        'some damaged stock has no recorded cost.',
            ),
          ],

          const SizedBox(height: 24),
          _SectionTitle(
            'Balances',
            subtitle: 'At close of ${BusinessDate.display(summary.asOf)}',
          ),
          _TileGrid(
            children: [
              _StatTile(
                label: 'Receivable',
                value: Money.formatCompact(positions.receivable),
                icon: Icons.call_received,
                caption:
                    '${positions.invoiceCount} open invoice'
                    '${positions.invoiceCount == 1 ? '' : 's'}',
                onTap: () =>
                    context.push('/ledgers/${LedgerScope.customers.path}'),
              ),
              _StatTile(
                label: 'Payable',
                value: Money.formatCompact(positions.payable),
                icon: Icons.call_made,
                caption:
                    '${positions.billCount} open bill'
                    '${positions.billCount == 1 ? '' : 's'}',
                onTap: () =>
                    context.push('/ledgers/${LedgerScope.suppliers.path}'),
              ),
              _StatTile(
                label: 'Customers in credit',
                value: Money.formatCompact(positions.customerCredits),
                icon: Icons.person_add_alt,
                onTap: () =>
                    context.push('/ledgers/${LedgerScope.customers.path}'),
              ),
              _StatTile(
                label: 'Suppliers in advance',
                value: Money.formatCompact(positions.supplierAdvances),
                icon: Icons.local_shipping_outlined,
                onTap: () =>
                    context.push('/ledgers/${LedgerScope.suppliers.path}'),
              ),
              _StatTile(
                label: 'Cash',
                value: Money.formatCompact(positions.cash),
                icon: Icons.payments_outlined,
                onTap: () =>
                    context.push('/registers/${RegisterKind.accounts.path}'),
              ),
              _StatTile(
                label: 'Bank',
                value: Money.formatCompact(positions.bank),
                icon: Icons.account_balance_outlined,
                onTap: () =>
                    context.push('/registers/${RegisterKind.accounts.path}'),
              ),
            ],
          ),

          const SizedBox(height: 24),
          _SectionTitle(
            'Inventory',
            subtitle:
                '${summary.stock.tracked} product'
                '${summary.stock.tracked == 1 ? '' : 's'} tracked',
          ),
          _TileGrid(
            children: [
              _StatTile(
                label: 'Units in stock',
                value: '${summary.stock.quantity}',
                icon: Icons.inventory_2_outlined,
                onTap: () => context.push('/inventory'),
              ),
              _StatTile(
                label: 'Stock value',
                value: Money.formatCompact(summary.stock.valuation),
                icon: Icons.sell_outlined,
                muted: summary.stock.valuation == null,
                onTap: () => context.push('/inventory'),
              ),
            ],
          ),

          if (summary.lowStock.isNotEmpty) ...[
            const SizedBox(height: 16),
            _LowStockCard(
              title: 'Low stock',
              items: [
                for (final item in summary.lowStock)
                  (item.name, '${item.quantity} / ${item.threshold}'),
              ],
            ),
          ],
          if (summary.lowMaterials.isNotEmpty) ...[
            const SizedBox(height: 16),
            _LowStockCard(
              title: 'Low materials',
              items: [
                for (final item in summary.lowMaterials)
                  (
                    item.name,
                    '${item.quantity} / ${measure(item.threshold, item.unit)}',
                  ),
              ],
            ),
          ],

          if (summary.expenses.isNotEmpty) ...[
            const SizedBox(height: 24),
            _SectionTitle('Expenses by category'),
            _BreakdownCard(rows: summary.expenses),
          ],

          if (summary.cashFlow.isNotEmpty) ...[
            const SizedBox(height: 24),
            _SectionTitle('Cash flow', subtitle: 'Excludes transfers'),
            _BreakdownCard(rows: summary.cashFlow),
          ],
        ],
      ],
    );
  }

  static String _rangeLabel(Period preset) {
    final range = preset.range;
    return range.from == range.to
        ? BusinessDate.display(range.from)
        : '${BusinessDate.display(range.from)} – ${BusinessDate.display(range.to)}';
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.title, {this.subtitle});

  final String title;
  final String? subtitle;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.baseline,
        textBaseline: TextBaseline.alphabetic,
        children: [
          Text(
            title,
            style: theme.textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w600,
            ),
          ),
          if (subtitle != null) ...[
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                subtitle!,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Two-column tile grid that grows with the text scale rather than clipping.
class _TileGrid extends StatelessWidget {
  const _TileGrid({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        const spacing = 12.0;
        final width = (constraints.maxWidth - spacing) / 2;
        return Wrap(
          spacing: spacing,
          runSpacing: spacing,
          children: [
            for (final child in children) SizedBox(width: width, child: child),
          ],
        );
      },
    );
  }
}

enum _Tone { neutral, positive, negative }

class _StatTile extends StatelessWidget {
  const _StatTile({
    required this.label,
    required this.value,
    required this.icon,
    this.caption,
    this.muted = false,
    this.tone = _Tone.neutral,
    this.onTap,
  });

  final String label;
  final String value;
  final IconData icon;
  final String? caption;
  final bool muted;
  final _Tone tone;

  /// Where the figure comes from. The web dashboard makes every metric a link
  /// into its underlying list; a tile reading "12 open invoices" that does
  /// nothing when tapped is a worse deal on a phone, where the alternative is
  /// several taps through the menu.
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final valueColor = switch (tone) {
      _Tone.positive => scheme.primary,
      _Tone.negative => scheme.error,
      _Tone.neutral => scheme.onSurface,
    };

    return Card(
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  Icon(icon, size: 16, color: scheme.onSurfaceVariant),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      label,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                value,
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w600,
                  color: muted ? scheme.onSurfaceVariant : valueColor,
                  fontStyle: muted ? FontStyle.italic : FontStyle.normal,
                  fontSize: muted ? 13 : null,
                ),
              ),
              if (caption != null) ...[
                const SizedBox(height: 2),
                Text(
                  caption!,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ],
              if (onTap != null) ...[
                const SizedBox(height: 6),
                Row(
                  children: [
                    Text(
                      'View',
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: scheme.primary,
                      ),
                    ),
                    Icon(Icons.chevron_right, size: 14, color: scheme.primary),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _LowStockCard extends StatelessWidget {
  const _LowStockCard({required this.title, required this.items});

  final String title;
  final List<(String, String)> items;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(
                  Icons.warning_amber_outlined,
                  size: 18,
                  color: scheme.error,
                ),
                const SizedBox(width: 8),
                Text(
                  '$title (${items.length})',
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
              ],
            ),
            const SizedBox(height: 10),
            for (final (name, level) in items)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(name, overflow: TextOverflow.ellipsis),
                    ),
                    Text(
                      level,
                      style: TextStyle(
                        color: scheme.error,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _BreakdownCard extends StatelessWidget {
  const _BreakdownCard({required this.rows});

  final List<LabelledAmount> rows;

  @override
  Widget build(BuildContext context) {
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
        child: Column(
          children: [
            for (final row in rows)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        _humanise(row.label),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    Text(
                      Money.formatPlain(row.amount),
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  /// Cash-flow rows come back as enum labels such as CUSTOMER_RECEIPT.
  static String _humanise(String label) {
    if (!label.contains('_') && label != label.toUpperCase()) return label;
    return label
        .split('_')
        .map(
          (word) => word.isEmpty
              ? word
              : word[0].toUpperCase() + word.substring(1).toLowerCase(),
        )
        .join(' ');
  }
}

class _Advisory extends StatelessWidget {
  const _Advisory(this.message);

  final String message;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.info_outline, size: 18, color: scheme.onSurfaceVariant),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              message,
              style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
            ),
          ),
        ],
      ),
    );
  }
}

class _EmptyState extends StatelessWidget {
  const _EmptyState();

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 64),
      child: Column(
        children: [
          const BrandEmblem(size: 96),
          const SizedBox(height: 16),
          Text('No activity yet', style: theme.textTheme.titleMedium),
          const SizedBox(height: 6),
          Text(
            'Figures will appear here once invoices, purchases and expenses '
            'are recorded for this period.',
            textAlign: TextAlign.center,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );
  }
}

class _ErrorBody extends StatelessWidget {
  const _ErrorBody({required this.error, required this.onRetry});

  final Object error;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final message = error is ApiException
        ? (error as ApiException).message
        : 'Something went wrong loading the dashboard.';

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(32),
      children: [
        const SizedBox(height: 48),
        Icon(
          Icons.cloud_off_outlined,
          size: 48,
          color: theme.colorScheme.onSurfaceVariant,
        ),
        const SizedBox(height: 16),
        Text(
          message,
          textAlign: TextAlign.center,
          style: theme.textTheme.bodyLarge,
        ),
        const SizedBox(height: 20),
        Center(
          child: FilledButton.tonal(
            onPressed: onRetry,
            child: const Text('Try again'),
          ),
        ),
      ],
    );
  }
}
