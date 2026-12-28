import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../api/api_exception.dart';
import '../auth/auth_controller.dart';
import '../common/business_date.dart';
import '../common/paged_controller.dart';
import '../common/paged_query.dart';
import '../common/widgets/app_shell.dart';
import '../common/widgets/async_view.dart';
import '../common/widgets/paged_list.dart';

/// An administrator account. Secrets are never returned by the API.
class AdminUser {
  const AdminUser({
    required this.id,
    required this.email,
    required this.displayName,
    required this.role,
    required this.isActive,
    required this.mustChangePassword,
  });

  final String id;
  final String email;
  final String displayName;
  final String role;
  final bool isActive;

  /// Has not yet replaced the password an administrator gave them.
  final bool mustChangePassword;

  bool get isSuperAdmin => role == 'SUPER_ADMIN';

  factory AdminUser.fromJson(Map<String, dynamic> json) => AdminUser(
    id: json['id'] as String? ?? '',
    email: json['email'] as String? ?? '',
    displayName: json['displayName'] as String? ?? '',
    role: json['role'] as String? ?? 'OWNER',
    isActive: json['isActive'] as bool? ?? true,
    mustChangePassword: json['mustChangePassword'] as bool? ?? false,
  );
}

class AuditEntry {
  const AuditEntry({
    required this.id,
    required this.action,
    required this.subjectId,
    required this.createdAt,
    required this.actorName,
    required this.subjectName,
  });

  final String id;
  final String action;
  final String subjectId;
  final String createdAt;

  /// Resolved by the server for the page being shown. Null means the record
  /// the entry refers to no longer exists.
  final String? actorName;
  final String? subjectName;

  factory AuditEntry.fromJson(Map<String, dynamic> json) => AuditEntry(
    id: json['id'] as String? ?? '',
    action: json['action'] as String? ?? '',
    subjectId: json['subjectId'] as String? ?? '',
    createdAt: json['createdAt'] as String? ?? '',
    actorName: json['actorName'] as String?,
    subjectName: json['subjectName'] as String?,
  );
}

final adminUsersProvider =
    AsyncNotifierProvider<AdminUsersController, PagedState<AdminUser>>(
      AdminUsersController.new,
    );

class AdminUsersController extends PagedController<AdminUser> {
  @override
  void watchInputs() => ref.watch(accountClientProvider);

  @override
  Future<ApiPage<AdminUser>> fetch(int page) => ref
      .read(accountClientProvider)
      .client
      .page<AdminUser>(
        '/erp/users',
        AdminUser.fromJson,
        query: {'page': '$page', 'pageSize': '20'},
      );
}

final auditProvider =
    AsyncNotifierProvider<AuditController, PagedState<AuditEntry>>(
      AuditController.new,
    );

class AuditController extends PagedController<AuditEntry> {
  @override
  void watchInputs() => ref.watch(accountClientProvider);

  @override
  Future<ApiPage<AuditEntry>> fetch(int page) => ref
      .read(accountClientProvider)
      .client
      .page<AuditEntry>(
        '/erp/audit',
        AuditEntry.fromJson,
        query: {'page': '$page', 'pageSize': '20'},
      );
}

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
      AsyncData(:final value) => PagedListView<AdminUser>(
        state: value,
        onRefresh: ref.read(adminUsersProvider.notifier).refresh,
        onLoadMore: ref.read(adminUsersProvider.notifier).loadMore,
        header: canWrite
            ? Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                child: Align(
                  alignment: Alignment.centerRight,
                  child: FilledButton.tonalIcon(
                    onPressed: () async {
                      final created = await showDialog<bool>(
                        context: context,
                        builder: (_) => const _NewUserDialog(),
                      );
                      if (created ?? false) {
                        ref.invalidate(adminUsersProvider);
                        ref.invalidate(auditProvider);
                      }
                    },
                    icon: const Icon(Icons.person_add_alt),
                    label: const Text('New user'),
                  ),
                ),
              )
            : null,
        itemBuilder: (context, user) {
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
            subtitle: Text(
              '${user.email}\n${roleLabel(user.role)}'
              '${user.mustChangePassword ? ' · Temporary password' : ''}',
            ),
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
        const PopupMenuDivider(),
        const PopupMenuItem(
          value: 'password',
          child: Text('Set temporary password'),
        ),
        const PopupMenuItem(
          value: 'authenticator',
          child: Text('Reset authenticator'),
        ),
      ],
      // onSelected is a void callback, so these futures are deliberately
      // unawaited: each reports its own outcome through a snackbar.
      onSelected: (choice) {
        if (choice == 'password') {
          unawaited(_resetPassword(context, ref));
        } else if (choice == 'authenticator') {
          unawaited(_resetAuthenticator(context, ref));
        } else {
          unawaited(
            _update(
              context,
              ref,
              role: choice == 'role'
                  ? (user.isSuperAdmin ? 'OWNER' : 'SUPER_ADMIN')
                  : user.role,
              isActive: choice == 'status' ? !user.isActive : user.isActive,
            ),
          );
        }
      },
    );
  }

  /// Sets a temporary password the user changes themselves afterwards.
  ///
  /// The server refuses this on your own account, so the failure path is a
  /// clear message rather than something to guard against here.
  Future<void> _resetPassword(BuildContext context, WidgetRef ref) async {
    final controller = TextEditingController();
    final entered = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('Temporary password for ${user.displayName}'),
        content: TextField(
          controller: controller,
          autofocus: true,
          obscureText: true,
          decoration: const InputDecoration(
            labelText: 'New password',
            helperText: '15 to 128 characters. Signs them out everywhere.',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, controller.text),
            child: const Text('Set password'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (entered == null || entered.isEmpty) return;
    try {
      await ref
          .read(apiClientProvider)
          .post('/erp/users/${user.id}/password', body: {'password': entered});
      ref.invalidate(auditProvider);
      if (context.mounted) showSuccess(context, 'Temporary password set.');
    } on ApiException catch (failure) {
      if (context.mounted) showApiError(context, failure);
    }
  }

  Future<void> _resetAuthenticator(BuildContext context, WidgetRef ref) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('Reset the authenticator for ${user.displayName}?'),
        content: const Text(
          'They will enrol a new authenticator at their next sign-in, and '
          'their recovery codes will stop working because those belong to '
          'the enrolment being replaced. Do this only when they have lost '
          'access to both.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('Reset'),
          ),
        ],
      ),
    );
    if (!(confirmed ?? false)) return;
    try {
      await ref
          .read(apiClientProvider)
          .post('/erp/users/${user.id}/authenticator/reset');
      ref.invalidate(adminUsersProvider);
      ref.invalidate(auditProvider);
      if (context.mounted) showSuccess(context, 'Authenticator cleared.');
    } on ApiException catch (failure) {
      if (context.mounted) showApiError(context, failure);
    }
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
      AsyncData(:final value) => PagedListView<AuditEntry>(
        state: value,
        emptyTitle: 'No audit entries',
        emptyMessage: 'Sign-ins and changes to records are listed here.',
        onRefresh: ref.read(auditProvider.notifier).refresh,
        onLoadMore: ref.read(auditProvider.notifier).loadMore,
        itemBuilder: (context, entry) {
          return ListTile(
            dense: true,
            isThreeLine: true,
            leading: const Icon(Icons.history, size: 20),
            title: Text(_label(entry.action)),
            // An audit trail of identifiers is not one anyone can read, so
            // name the record and the person who changed it.
            subtitle: Text(
              '${entry.subjectName ?? 'Record no longer exists'}\n'
              'By ${entry.actorName ?? 'a removed account'} · '
              '${_timestamp(entry.createdAt)}',
            ),
          );
        },
      ),
      _ => const Center(child: CircularProgressIndicator()),
    };
  }

  static String _label(String action) => switch (action) {
    'USER_CREATE' => 'Account created',
    'USER_ACCESS_UPDATE' => 'Account access changed',
    'PASSWORD_CHANGE' => 'Password changed',
    'USER_RECOVERED_OFFLINE' => 'Access recovered on the server',
    'SIGN_IN_WEB' => 'Signed in on the web',
    'SIGN_IN_PHONE' => 'Signed in on a phone',
    'SIGN_OUT' => 'Signed out',
    'SESSION_REVOKE' => 'Other sessions signed out',
    'AUTHENTICATOR_ENROL' => 'Authenticator set up',
    'RECOVERY_CODES_CREATE' => 'Recovery codes created',
    'RECOVERY_CODE_USE' => 'Recovery code used',
    'CUSTOMER_PRICE_SET' => 'Customer price set',
    'ACCOUNT_CREATE' => 'Payment account added',
    'ACCOUNT_UPDATE' => 'Payment account updated',
    'EMPLOYEE_CREATE' => 'Employee added',
    'EMPLOYEE_UPDATE' => 'Employee updated',
    'CATEGORY_CREATE' => 'Expense category added',
    'CATEGORY_UPDATE' => 'Expense category updated',
    'BUSINESS_SETTINGS_UPDATE' => 'Business settings updated',
    'PURCHASE_DRAFT_CANCEL' => 'Purchase draft cancelled',
    'ALLOCATION_CREATE' => 'Payment allocated',
    'ALLOCATION_RELEASE' => 'Allocation removed',
    'DAMAGE_COST_CORRECTION' => 'Cost of damage supplied',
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

  /// In factory time, so the same event reads the same on every device.
  static String _timestamp(String raw) {
    final parsed = DateTime.tryParse(raw);
    return parsed == null ? raw : BusinessDate.moment(parsed);
  }
}

/// Creates an account. Its first sign-in enrols an authenticator and replaces
/// the password entered here.
class _NewUserDialog extends ConsumerStatefulWidget {
  const _NewUserDialog();

  @override
  ConsumerState<_NewUserDialog> createState() => _NewUserDialogState();
}

class _NewUserDialogState extends ConsumerState<_NewUserDialog> {
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  String _role = 'OWNER';
  bool _busy = false;
  ApiException? _failure;

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _create() async {
    setState(() {
      _busy = true;
      _failure = null;
    });
    try {
      await ref
          .read(apiClientProvider)
          .post(
            '/erp/users',
            body: {
              'displayName': _name.text.trim(),
              'email': _email.text.trim(),
              'password': _password.text,
              'role': _role,
            },
          );
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (failure) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _failure = failure;
      });
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('New user'),
    scrollable: true,
    content: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        _field(_name, 'Name', 'displayName'),
        _field(_email, 'Email', 'email', keyboard: TextInputType.emailAddress),
        _field(
          _password,
          'Temporary password',
          'password',
          secret: true,
          helper:
              '15 to 128 characters. They must replace it at first sign-in.',
        ),
        DropdownButtonFormField<String>(
          initialValue: _role,
          decoration: const InputDecoration(
            labelText: 'Role',
            border: OutlineInputBorder(),
          ),
          items: [
            for (final role in const ['OWNER', 'SUPER_ADMIN'])
              DropdownMenuItem(value: role, child: Text(roleLabel(role))),
          ],
          onChanged: _busy ? null : (value) => _role = value!,
        ),
        if (_failure != null)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Text(
              _failure!.message,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ),
      ],
    ),
    actions: [
      TextButton(
        onPressed: _busy ? null : () => Navigator.pop(context),
        child: const Text('Cancel'),
      ),
      FilledButton(
        onPressed: _busy ? null : _create,
        child: const Text('Create user'),
      ),
    ],
  );

  Widget _field(
    TextEditingController controller,
    String label,
    String key, {
    bool secret = false,
    String? helper,
    TextInputType? keyboard,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: TextField(
      controller: controller,
      enabled: !_busy,
      obscureText: secret,
      keyboardType: keyboard,
      decoration: InputDecoration(
        labelText: label,
        helperText: helper,
        helperMaxLines: 2,
        errorText: _failure?.fieldErrors[key]?.first,
        border: const OutlineInputBorder(),
      ),
    ),
  );
}
