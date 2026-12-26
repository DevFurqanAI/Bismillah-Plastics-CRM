import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../api/api_exception.dart';
import '../auth/auth_controller.dart';
import '../common/widgets/app_shell.dart';
import '../common/widgets/async_view.dart';

/// An administrator account. Secrets are never returned by the API.
class AdminUser {
  const AdminUser({
    required this.id,
    required this.email,
    required this.displayName,
    required this.role,
    required this.isActive,
  });

  final String id;
  final String email;
  final String displayName;
  final String role;
  final bool isActive;

  bool get isSuperAdmin => role == 'SUPER_ADMIN';

  factory AdminUser.fromJson(Map<String, dynamic> json) => AdminUser(
    id: json['id'] as String? ?? '',
    email: json['email'] as String? ?? '',
    displayName: json['displayName'] as String? ?? '',
    role: json['role'] as String? ?? 'OWNER',
    isActive: json['isActive'] as bool? ?? true,
  );
}

class AuditEntry {
  const AuditEntry({
    required this.id,
    required this.action,
    required this.subjectId,
    required this.createdAt,
  });

  final String id;
  final String action;
  final String subjectId;
  final String createdAt;

  factory AuditEntry.fromJson(Map<String, dynamic> json) => AuditEntry(
    id: json['id'] as String? ?? '',
    action: json['action'] as String? ?? '',
    subjectId: json['subjectId'] as String? ?? '',
    createdAt: json['createdAt'] as String? ?? '',
  );
}

final adminUsersProvider = FutureProvider<ApiPage<AdminUser>>(
  (ref) => ref
      .watch(apiClientProvider)
      .page<AdminUser>(
        '/erp/users',
        AdminUser.fromJson,
        query: {'page': '1', 'pageSize': '50'},
      ),
);

final auditProvider = FutureProvider<ApiPage<AuditEntry>>(
  (ref) => ref
      .watch(apiClientProvider)
      .page<AuditEntry>(
        '/erp/audit',
        AuditEntry.fromJson,
        query: {'page': '1', 'pageSize': '50'},
      ),
);

/// Super Admin only: accounts and the administrative audit trail.
class AdministrationScreen extends ConsumerWidget {
  const AdministrationScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final permissions = ref.watch(permissionsProvider);
    if (!permissions.contains('users.read')) {
      return const AppShell(
        title: 'Administration',
        body: EmptyState(
          title: 'Not available',
          message:
              'Only a Super Admin can manage accounts and view the audit '
              'history.',
          icon: Icons.lock_outline,
        ),
      );
    }

    return DefaultTabController(
      length: 2,
      child: AppShell(
        title: 'Administration',
        body: Column(
          children: [
            const TabBar(
              tabs: [
                Tab(text: 'Accounts'),
                Tab(text: 'Audit history'),
              ],
            ),
            Expanded(child: TabBarView(children: [_UsersTab(), _AuditTab()])),
          ],
        ),
      ),
    );
  }
}

class _UsersTab extends ConsumerWidget {
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final users = ref.watch(adminUsersProvider);
    final auth = ref.watch(authControllerProvider);
    final selfId = auth is AuthSignedIn ? auth.identity.id : '';
    final canWrite = ref.watch(permissionsProvider).contains('users.write');

    return switch (users) {
      AsyncError(:final error) => ErrorState(
        error: error,
        onRetry: () => ref.invalidate(adminUsersProvider),
      ),
      AsyncData(:final value) => RefreshIndicator(
        onRefresh: () async => ref.invalidate(adminUsersProvider),
        child: ListView.builder(
          physics: const AlwaysScrollableScrollPhysics(),
          itemCount: value.data.length,
          itemBuilder: (context, index) {
            final user = value.data[index];
            final isSelf = user.id == selfId;
            return ListTile(
              leading: CircleAvatar(
                child: Text(
                  user.displayName.isEmpty
                      ? '?'
                      : user.displayName.characters.first.toUpperCase(),
                ),
              ),
              title: Row(
                children: [
                  Expanded(child: Text(user.displayName)),
                  if (!user.isActive)
                    Text(
                      'Disabled',
                      style: TextStyle(
                        fontSize: 11,
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                ],
              ),
              subtitle: Text('${user.email}\n${roleLabel(user.role)}'),
              isThreeLine: true,
              trailing: canWrite && !isSelf
                  ? _UserMenu(user: user)
                  : isSelf
                  ? const Chip(
                      label: Text('You'),
                      visualDensity: VisualDensity.compact,
                    )
                  : null,
            );
          },
        ),
      ),
      _ => const Center(child: CircularProgressIndicator()),
    };
  }
}

class _UserMenu extends ConsumerWidget {
  const _UserMenu({required this.user});

  final AdminUser user;

  Future<void> _update(
    BuildContext context,
    WidgetRef ref, {
    required String role,
    required bool isActive,
  }) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Apply change?'),
        content: Text(
          'Changing ${user.displayName}\'s access signs them out of every '
          'device immediately.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('Apply'),
          ),
        ],
      ),
    );
    if (!(confirmed ?? false)) return;

    try {
      await ref
          .read(apiClientProvider)
          .patch(
            '/erp/users/${user.id}',
            body: {'role': role, 'isActive': isActive},
          );
      ref.invalidate(adminUsersProvider);
      ref.invalidate(auditProvider);
      if (context.mounted) showSuccess(context, 'Account updated.');
    } on ApiException catch (failure) {
      // SELF_CHANGE and ACCESS_CHANGED surface here with a clear message.
      if (context.mounted) showApiError(context, failure);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return PopupMenuButton<String>(
      itemBuilder: (context) => [
        PopupMenuItem(
          value: 'status',
          child: Text(user.isActive ? 'Disable account' : 'Enable account'),
        ),
        PopupMenuItem(
          value: 'role',
          child: Text(
            user.isSuperAdmin
                ? 'Change to ${roleLabel('OWNER')}'
                : 'Change to ${roleLabel('SUPER_ADMIN')}',
          ),
        ),
      ],
      onSelected: (choice) => _update(
        context,
        ref,
        role: choice == 'role'
            ? (user.isSuperAdmin ? 'OWNER' : 'SUPER_ADMIN')
            : user.role,
        isActive: choice == 'status' ? !user.isActive : user.isActive,
      ),
    );
  }
}

class _AuditTab extends ConsumerWidget {
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final audit = ref.watch(auditProvider);

    return switch (audit) {
      AsyncError(:final error) => ErrorState(
        error: error,
        onRetry: () => ref.invalidate(auditProvider),
      ),
      AsyncData(:final value) when value.data.isEmpty => const EmptyState(
        title: 'No audit entries',
        message: 'Administrative actions are recorded here.',
        icon: Icons.history,
      ),
      AsyncData(:final value) => RefreshIndicator(
        onRefresh: () async => ref.invalidate(auditProvider),
        child: ListView.builder(
          physics: const AlwaysScrollableScrollPhysics(),
          itemCount: value.data.length,
          itemBuilder: (context, index) {
            final entry = value.data[index];
            return ListTile(
              dense: true,
              leading: const Icon(Icons.history, size: 20),
              title: Text(_label(entry.action)),
              subtitle: Text(_timestamp(entry.createdAt)),
            );
          },
        ),
      ),
      _ => const Center(child: CircularProgressIndicator()),
    };
  }

  static String _label(String action) => switch (action) {
    'USER_CREATE' => 'Account created',
    'USER_ACCESS_UPDATE' => 'Account access changed',
    'PASSWORD_CHANGE' => 'Password changed',
    'ACCOUNT_UPDATE' => 'Payment account updated',
    'EMPLOYEE_CREATE' => 'Employee added',
    'EMPLOYEE_UPDATE' => 'Employee updated',
    'CATEGORY_CREATE' => 'Expense category added',
    'CATEGORY_UPDATE' => 'Expense category updated',
    'BUSINESS_SETTINGS_UPDATE' => 'Business settings updated',
    'PURCHASE_DRAFT_CANCEL' => 'Purchase draft cancelled',
    _ =>
      action
          .split('_')
          .map(
            (word) => word.isEmpty
                ? word
                : word[0].toUpperCase() + word.substring(1).toLowerCase(),
          )
          .join(' '),
  };

  /// Timestamps are UTC ISO-8601; show them in the device's local time.
  static String _timestamp(String raw) {
    final parsed = DateTime.tryParse(raw);
    if (parsed == null) return raw;
    final local = parsed.toLocal();
    String two(int value) => value.toString().padLeft(2, '0');
    return '${two(local.day)}/${two(local.month)}/${local.year} '
        '${two(local.hour)}:${two(local.minute)}';
  }
}
