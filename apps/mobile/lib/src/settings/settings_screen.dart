import 'dart:async';

import '../common/build_info.dart';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_exception.dart';
import '../auth/auth_controller.dart';
import '../common/widgets/app_shell.dart';
import '../common/widgets/async_view.dart';
import '../common/widgets/unsaved_changes.dart';
import '../common/widgets/brand.dart';

/// Business details printed on documents.
class BusinessSettings {
  const BusinessSettings({
    required this.name,
    required this.phone,
    required this.email,
    required this.address,
    required this.invoiceFooter,
    required this.revision,
  });

  final String name;
  final String phone;
  final String email;
  final String address;
  final String invoiceFooter;

  /// Zero until settings are saved for the first time.
  final int revision;

  factory BusinessSettings.fromJson(Map<String, dynamic> json) =>
      BusinessSettings(
        name: json['name'] as String? ?? '',
        phone: json['phone'] as String? ?? '',
        email: json['email'] as String? ?? '',
        address: json['address'] as String? ?? '',
        invoiceFooter: json['invoiceFooter'] as String? ?? '',
        revision: json['revision'] as int? ?? 0,
      );
}

final settingsProvider = FutureProvider<BusinessSettings>((ref) async {
  final body = await ref.watch(apiClientProvider).record('/erp/settings');
  return BusinessSettings.fromJson(body);
});

class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final settings = ref.watch(settingsProvider);
    final auth = ref.watch(authControllerProvider);
    final identity = auth is AuthSignedIn ? auth.identity : null;

    return AppShell(
      title: 'Settings',
      body: switch (settings) {
        AsyncError(:final error) => ErrorState(
          error: error,
          onRetry: () => ref.invalidate(settingsProvider),
        ),
        AsyncData(:final value) => _SettingsForm(
          settings: value,
          accountEmail: identity?.email ?? '',
          accountName: identity?.displayName ?? '',
          accountRole: identity?.role ?? '',
        ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _SettingsForm extends ConsumerStatefulWidget {
  const _SettingsForm({
    required this.settings,
    required this.accountEmail,
    required this.accountName,
    required this.accountRole,
  });

  final BusinessSettings settings;
  final String accountEmail;
  final String accountName;
  final String accountRole;

  @override
  ConsumerState<_SettingsForm> createState() => _SettingsFormState();
}

class _SettingsFormState extends ConsumerState<_SettingsForm> {
  late final _name = TextEditingController(text: widget.settings.name);
  late final _phone = TextEditingController(text: widget.settings.phone);
  late final _email = TextEditingController(text: widget.settings.email);
  late final _address = TextEditingController(text: widget.settings.address);
  late final _footer = TextEditingController(
    text: widget.settings.invoiceFooter,
  );
  bool _busy = false;
  Map<String, List<String>> _fieldErrors = const {};

  String _snapshot() => [
    _name.text,
    _phone.text,
    _email.text,
    _address.text,
    _footer.text,
  ].join('');

  /// Re-baselined after each successful save, because this screen stays open:
  /// editing again afterwards has to warn again.
  late String _baseline = _snapshot();

  bool _hasChanges() => _snapshot() != _baseline;

  @override
  void dispose() {
    for (final controller in [_name, _phone, _email, _address, _footer]) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (_name.text.trim().isEmpty) {
      showApiError(context, _Problem('The business name is required.'));
      return;
    }
    setState(() {
      _busy = true;
      _fieldErrors = const {};
    });

    try {
      await ref
          .read(apiClientProvider)
          .patch(
            '/erp/settings',
            body: {
              'name': _name.text.trim(),
              'phone': _phone.text.trim(),
              'email': _email.text.trim(),
              'address': _address.text.trim(),
              'invoiceFooter': _footer.text.trim(),
              'revision': widget.settings.revision,
            },
          );
      ref.invalidate(settingsProvider);
      _baseline = _snapshot();
      if (mounted) showSuccess(context, 'Settings saved.');
    } on ApiException catch (failure) {
      if (!mounted) return;
      setState(() => _fieldErrors = failure.fieldErrors);
      showApiError(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final canWrite = ref.watch(permissionsProvider).contains('erp.write');

    return UnsavedChangesGuard(
      hasChanges: _hasChanges,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Center(child: BrandEmblem(size: 96)),
          const SizedBox(height: 24),

          Text('Business details', style: theme.textTheme.titleSmall),
          const SizedBox(height: 4),
          Text(
            'Shown on printed invoices, bills and statements.',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 16),

          _field(_name, 'Business name', required: true, errorKey: 'name'),
          _field(_phone, 'Phone', errorKey: 'phone'),
          _field(_email, 'Email', errorKey: 'email'),
          _field(_address, 'Address', maxLines: 2, errorKey: 'address'),
          _field(
            _footer,
            'Invoice footer',
            maxLines: 2,
            errorKey: 'invoiceFooter',
          ),

          if (canWrite)
            FilledButton(
              onPressed: _busy ? null : _save,
              style: FilledButton.styleFrom(
                padding: const EdgeInsets.symmetric(vertical: 16),
              ),
              child: _busy
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Text('Save settings'),
            ),

          const Divider(height: 40),
          Text('Your account', style: theme.textTheme.titleSmall),
          const SizedBox(height: 12),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.person_outline),
            title: Text(widget.accountName),
            subtitle: Text(widget.accountEmail),
            trailing: Chip(
              label: Text(roleLabel(widget.accountRole)),
              visualDensity: VisualDensity.compact,
            ),
          ),
          const SizedBox(height: 8),
          // Password and authenticator changes revoke every session, which is
          // disruptive on a shared factory phone, so they stay on the web app.
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: theme.colorScheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  Icons.lock_outline,
                  size: 18,
                  color: theme.colorScheme.onSurfaceVariant,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'Change your password, replace your authenticator or '
                    'regenerate recovery codes from the web workspace. Those '
                    'actions sign you out of every device.',
                    style: TextStyle(
                      fontSize: 12,
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),
          OutlinedButton.icon(
            onPressed: () =>
                ref.read(authControllerProvider.notifier).signOut(),
            icon: const Icon(Icons.logout),
            label: const Text('Sign out'),
            style: OutlinedButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: 14),
            ),
          ),
          const SizedBox(height: 24),
          const Center(child: _BuildStamp()),
        ],
      ),
    );
  }

  Widget _field(
    TextEditingController controller,
    String label, {
    bool required = false,
    int maxLines = 1,
    String? errorKey,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: TextFormField(
      controller: controller,
      enabled: !_busy,
      maxLines: maxLines,
      decoration: InputDecoration(
        labelText: required ? '$label *' : label,
        border: const OutlineInputBorder(),
        errorText: errorKey == null ? null : _fieldErrors[errorKey]?.first,
      ),
    ),
  );
}

class _Problem implements ApiException {
  _Problem(this.message);

  @override
  final String message;
  @override
  int get statusCode => 0;
  @override
  String get code => 'INCOMPLETE_FORM';
  @override
  String? get requestId => null;
  @override
  Map<String, List<String>> get fieldErrors => const {};
  @override
  bool get isUnauthorized => false;
  @override
  bool get isConflict => false;
  @override
  bool get isValidation => true;
  @override
  bool get isTransient => false;
  @override
  bool get isNetworkFailure => false;
}

/// Shows the installed build so a bug report can name it. The lookup itself
/// lives in build_info.dart, where it is covered by tests.
class _BuildStamp extends StatefulWidget {
  const _BuildStamp();

  @override
  State<_BuildStamp> createState() => _BuildStampState();
}

class _BuildStampState extends State<_BuildStamp> {
  String? _stamp;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    final stamp = await installedBuildLabel();
    if (mounted) setState(() => _stamp = stamp);
  }

  @override
  Widget build(BuildContext context) {
    final stamp = _stamp;
    if (stamp == null) return const SizedBox.shrink();
    final theme = Theme.of(context);
    return Text(
      stamp,
      style: theme.textTheme.bodySmall?.copyWith(
        color: theme.colorScheme.onSurfaceVariant,
      ),
    );
  }
}
