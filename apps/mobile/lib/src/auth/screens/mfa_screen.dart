import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../../api/api_exception.dart';
import '../auth_controller.dart';
import '../auth_models.dart';

/// Handles both MFA paths: enrolling a new authenticator (shows the setup key
/// as a QR code) and verifying a code from an existing one.
class MfaScreen extends ConsumerStatefulWidget {
  const MfaScreen({super.key});

  @override
  ConsumerState<MfaScreen> createState() => _MfaScreenState();
}

class _MfaScreenState extends ConsumerState<MfaScreen> {
  final _code = TextEditingController();
  bool _busy = false;
  String? _error;
  bool _usingRecoveryCode = false;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final value = _code.text.trim();
    if (value.isEmpty) return;

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final controller = ref.read(authControllerProvider.notifier);
      if (_usingRecoveryCode) {
        await controller.submitRecoveryCode(value);
        if (mounted) {
          _code.clear();
          setState(() => _usingRecoveryCode = false);
        }
      } else {
        await controller.submitMfaCode(value);
      }
    } on ApiException catch (failure) {
      if (!mounted) return;
      setState(() => _error = failure.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    if (auth is! AuthAwaitingMfa) {
      // The router is already redirecting; avoid a frame of broken UI.
      return const Scaffold(body: SizedBox.shrink());
    }

    final challenge = auth.challenge;
    final theme = Theme.of(context);

    return Scaffold(
      appBar: AppBar(
        title: Text(challenge.isEnrollment ? 'Set up authenticator' : 'Verify'),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back),
          tooltip: 'Cancel sign-in',
          onPressed: _busy
              ? null
              : () => ref.read(authControllerProvider.notifier).cancelMfa(),
        ),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (challenge.isEnrollment && challenge.setupKey != null)
                    _EnrollmentInstructions(
                      challenge: challenge,
                      email: auth.email,
                    )
                  else
                    Text(
                      _usingRecoveryCode ? 'Enter one of your recovery codes.' : 'Enter the 6-digit code from your authenticator app.',
                      style: theme.textTheme.bodyLarge,
                    ),
                  const SizedBox(height: 24),

                  if (_error != null)
                    Container(
                      margin: const EdgeInsets.only(bottom: 16),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: theme.colorScheme.errorContainer,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        _error!,
                        style: TextStyle(
                          color: theme.colorScheme.onErrorContainer,
                        ),
                      ),
                    ),

                  TextField(
                    controller: _code,
                    enabled: !_busy,
                    autofocus: true,
                    keyboardType: _usingRecoveryCode
                        ? TextInputType.text
                        : TextInputType.number,
                    inputFormatters: _usingRecoveryCode
                        ? null
                        : [
                            FilteringTextInputFormatter.digitsOnly,
                            LengthLimitingTextInputFormatter(6),
                          ],
                    textAlign: _usingRecoveryCode
                        ? TextAlign.start
                        : TextAlign.center,
                    style: _usingRecoveryCode
                        ? null
                        : const TextStyle(fontSize: 28, letterSpacing: 8),
                    decoration: InputDecoration(
                      labelText: _usingRecoveryCode
                          ? 'Recovery code'
                          : 'Authentication code',
                      hintText: _usingRecoveryCode
                          ? 'xxxxxxxx-xxxxxxxx-xxxxxxxx-xxxxxxxx'
                          : null,
                      border: const OutlineInputBorder(),
                    ),
                    onSubmitted: (_) => _busy ? null : _submit(),
                  ),
                  const SizedBox(height: 24),

                  FilledButton(
                    onPressed: _busy ? null : _submit,
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 16),
                    ),
                    child: _busy
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : Text(
                            challenge.isEnrollment
                                ? 'Confirm and sign in'
                                : 'Sign in',
                          ),
                  ),

                  if (!challenge.isEnrollment) ...[
                    const SizedBox(height: 8),
                    TextButton(
                      onPressed: _busy
                          ? null
                          : () => setState(() {
                              _usingRecoveryCode = !_usingRecoveryCode;
                              _code.clear();
                              _error = null;
                            }),
                      child: Text(
                        _usingRecoveryCode
                            ? 'Use an authenticator code instead'
                            : 'Use a recovery code instead',
                      ),
                    ),
                  ],

                  const SizedBox(height: 16),
                  Text(
                    // The server refuses a TOTP step it has already accepted, so
                    // a reused code fails even though the app still shows it.
                    'If a code is rejected, wait for the next one before retrying.',
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                    textAlign: TextAlign.center,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _EnrollmentInstructions extends StatelessWidget {
  const _EnrollmentInstructions({required this.challenge, required this.email});

  final MfaChallenge challenge;
  final String email;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final setupKey = challenge.setupKey!;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          'Scan this with Google Authenticator, then enter the 6-digit code it '
          'shows.',
          style: theme.textTheme.bodyLarge,
        ),
        const SizedBox(height: 20),
        Center(
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(8),
            ),
            child: QrImageView(
              data: challenge.otpauthUri(email),
              size: 200,
              backgroundColor: Colors.white,
            ),
          ),
        ),
        const SizedBox(height: 20),
        Text(
          'Or enter this key manually:',
          style: theme.textTheme.bodySmall?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
          ),
        ),
        const SizedBox(height: 6),
        Row(
          children: [
            Expanded(
              child: SelectableText(
                setupKey,
                style: theme.textTheme.titleMedium?.copyWith(
                  fontFamily: 'monospace',
                  letterSpacing: 1.5,
                ),
              ),
            ),
            IconButton(
              icon: const Icon(Icons.copy_outlined),
              tooltip: 'Copy key',
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: setupKey));
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('Setup key copied')),
                  );
                }
              },
            ),
          ],
        ),
        const SizedBox(height: 8),
        Text(
          'This key is shown once and cannot be recovered. Finish setup now.',
          style: theme.textTheme.bodySmall?.copyWith(
            color: theme.colorScheme.error,
          ),
        ),
      ],
    );
  }
}
