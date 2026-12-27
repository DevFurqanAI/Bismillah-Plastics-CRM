import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../common/business_date.dart';
import '../../common/widgets/async_view.dart';
import '../auth_controller.dart';
import '../auth_models.dart';

final _codesLeftProvider = FutureProvider.autoDispose<int>(
  (ref) => ref.watch(authRepositoryProvider).recoveryCodesLeft(),
);

final _sessionsProvider = FutureProvider.autoDispose<List<DeviceSession>>(
  (ref) => ref.watch(authRepositoryProvider).sessions(),
);

/// Password, recovery codes and signed-in devices for the user's own account.
class AccountSecurityScreen extends ConsumerWidget {
  const AccountSecurityScreen({super.key});

  Future<void> _end(
    BuildContext context,
    WidgetRef ref,
    Future<void> Function() action,
    String done,
  ) async {
    try {
      await action();
      ref.invalidate(_sessionsProvider);
      if (context.mounted) showSuccess(context, done);
    } on ApiException catch (failure) {
      if (context.mounted) showApiError(context, failure);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final left = ref.watch(_codesLeftProvider);
    final sessions = ref.watch(_sessionsProvider);
    final auth = ref.read(authRepositoryProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Account security')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.password),
            title: const Text('Change password'),
            subtitle: const Text('Signs you out of every device.'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.push<void>(
              context,
              MaterialPageRoute(builder: (_) => const ChangePasswordScreen()),
            ),
          ),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.key_outlined),
            title: const Text('Recovery codes'),
            subtitle: Text(switch (left) {
              AsyncData(value: 0) =>
                'None left. Without them, losing your authenticator locks you '
                    'out.',
              AsyncData(:final value) => '$value unused',
              AsyncError() => 'Could not check how many are left.',
              _ => 'Checking…',
            }),
            trailing: const Icon(Icons.chevron_right),
            onTap: () async {
              await Navigator.push<void>(
                context,
                MaterialPageRoute(builder: (_) => const RecoveryCodesScreen()),
              );
              ref.invalidate(_codesLeftProvider);
              ref.invalidate(_sessionsProvider);
            },
          ),
          const Divider(height: 32),
          Text('Signed-in devices', style: theme.textTheme.titleSmall),
          ...switch (sessions) {
            AsyncData(:final value) => [
              for (final session in value)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(
                    session.isPhone ? Icons.phone_android : Icons.computer,
                  ),
                  title: Text(session.isPhone ? 'Mobile app' : 'Web browser'),
                  subtitle: Text(
                    'Signed in ${BusinessDate.moment(session.createdAt)}',
                  ),
                  trailing: session.isCurrent
                      ? const Chip(label: Text('This phone'))
                      : TextButton(
                          onPressed: () => _end(
                            context,
                            ref,
                            () => auth.endSession(session.id),
                            'Signed out there.',
                          ),
                          child: const Text('Sign out'),
                        ),
                ),
              if (value.length > 1)
                OutlinedButton(
                  onPressed: () => _end(
                    context,
                    ref,
                    auth.endOtherSessions,
                    'Signed out everywhere else.',
                  ),
                  child: const Text('Sign out everywhere else'),
                ),
            ],
            AsyncError(:final error) => [
              Text(
                error is ApiException
                    ? error.message
                    : 'Could not load devices.',
              ),
              TextButton(
                onPressed: () => ref.invalidate(_sessionsProvider),
                child: const Text('Try again'),
              ),
            ],
            _ => const [LinearProgressIndicator()],
          },
        ],
      ),
    );
  }
}

/// Changes the user's own password. Also the only screen available to an
/// account whose password was set by an administrator.
class ChangePasswordScreen extends ConsumerStatefulWidget {
  const ChangePasswordScreen({super.key, this.forced = false});

  final bool forced;

  @override
  ConsumerState<ChangePasswordScreen> createState() =>
      _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends ConsumerState<ChangePasswordScreen> {
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _again = TextEditingController();
  final _code = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final field in [_current, _next, _again, _code]) {
      field.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    // Counted in characters, as the server does, not in UTF-16 units.
    final length = _next.text.runes.length;
    final problem = length < 15 || length > 128
        ? 'Use 15 to 128 characters.'
        : _next.text != _again.text
        ? 'The new passwords do not match.'
        : _next.text == _current.text
        ? 'Choose a password you are not already using.'
        : _code.text.length != 6
        ? 'Enter the 6-digit code from your authenticator.'
        : null;
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      // Signs out on success, and the router takes it from there.
      await ref
          .read(authControllerProvider.notifier)
          .changePassword(
            password: _current.text,
            nextPassword: _next.text,
            code: _code.text,
          );
    } on ApiException catch (failure) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = failure.isNetworkFailure
            ? 'The change could not be confirmed. If you are asked to sign in '
                  'again, use the new password.'
            : failure.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(widget.forced ? 'Choose your password' : 'Change password'),
      actions: [
        if (widget.forced)
          TextButton(
            onPressed: _busy
                ? null
                : () => ref.read(authControllerProvider.notifier).signOut(),
            child: const Text('Sign out'),
          ),
      ],
    ),
    body: AutofillGroup(
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(
            widget.forced
                ? 'An administrator set your current password. Choose one only '
                      'you know to continue, then sign in again with it.'
                : 'This signs you out of every device, this one included.',
          ),
          const SizedBox(height: 16),
          _field(_current, 'Current password', AutofillHints.password),
          _field(
            _next,
            'New password',
            AutofillHints.newPassword,
            helper: '15 to 128 characters.',
          ),
          _field(_again, 'New password again', AutofillHints.newPassword),
          CodeField(controller: _code, enabled: !_busy),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 16),
              child: Text(
                _error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ),
          FilledButton(
            onPressed: _busy ? null : _submit,
            style: FilledButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: 16),
            ),
            child: Text(_busy ? 'Changing…' : 'Change password'),
          ),
        ],
      ),
    ),
  );

  Widget _field(
    TextEditingController controller,
    String label,
    String autofill, {
    String? helper,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: TextField(
      controller: controller,
      enabled: !_busy,
      obscureText: true,
      autofillHints: [autofill],
      decoration: InputDecoration(
        labelText: label,
        helperText: helper,
        border: const OutlineInputBorder(),
      ),
    ),
  );
}

/// A fresh code from the authenticator app.
class CodeField extends StatelessWidget {
  const CodeField({super.key, required this.controller, required this.enabled});

  final TextEditingController controller;
  final bool enabled;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: TextField(
      controller: controller,
      enabled: enabled,
      keyboardType: TextInputType.number,
      inputFormatters: [
        FilteringTextInputFormatter.digitsOnly,
        LengthLimitingTextInputFormatter(6),
      ],
      decoration: const InputDecoration(
        labelText: 'Authenticator code',
        helperText: 'Use a new one, not the code you signed in with.',
        border: OutlineInputBorder(),
      ),
    ),
  );
}

/// Issues new recovery codes and shows them once. They are never stored on the
/// phone, copied automatically or logged.
class RecoveryCodesScreen extends ConsumerStatefulWidget {
  const RecoveryCodesScreen({super.key});

  @override
  ConsumerState<RecoveryCodesScreen> createState() =>
      _RecoveryCodesScreenState();
}

class _RecoveryCodesScreenState extends ConsumerState<RecoveryCodesScreen> {
  final _password = TextEditingController();
  final _code = TextEditingController();
  List<String>? _codes;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _generate() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final codes = await ref
          .read(authControllerProvider.notifier)
          .generateRecoveryCodes(password: _password.text, code: _code.text);
      if (mounted) setState(() => _codes = codes);
    } on ApiException catch (failure) {
      if (mounted) setState(() => _error = failure.message);
    } finally {
      _password.clear();
      _code.clear();
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final codes = _codes;
    return Scaffold(
      appBar: AppBar(title: const Text('Recovery codes')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: codes != null
            ? [
                const Text(
                  'Write these down and keep them somewhere safe. Each works '
                  'once, and they are not shown again.',
                ),
                const SizedBox(height: 16),
                for (final code in codes)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Text(
                      code,
                      style: const TextStyle(fontFamily: 'monospace'),
                    ),
                  ),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('I have written them down'),
                ),
              ]
            : [
                const Text(
                  'New codes replace any you already have, and sign out your '
                  'other devices.',
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: _password,
                  enabled: !_busy,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'Current password',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 16),
                CodeField(controller: _code, enabled: !_busy),
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: Text(
                      _error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  ),
                FilledButton(
                  onPressed: _busy ? null : _generate,
                  child: Text(_busy ? 'Generating…' : 'Generate new codes'),
                ),
              ],
      ),
    );
  }
}
