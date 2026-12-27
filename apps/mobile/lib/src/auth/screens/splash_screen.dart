import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../common/widgets/brand.dart';
import '../auth_controller.dart';

/// Shown while the stored session is read and confirmed with the server, and
/// while the server cannot be reached to confirm it.
class SplashScreen extends ConsumerWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final controller = ref.read(authControllerProvider.notifier);
    return Scaffold(
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const BrandHeader(),
              const SizedBox(height: 32),
              if (auth case AuthUnconfirmed(:final message)) ...[
                Text(message, textAlign: TextAlign.center),
                const SizedBox(height: 4),
                const Text(
                  'You are still signed in.',
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: controller.restore,
                  child: const Text('Try again'),
                ),
                TextButton(
                  onPressed: controller.signOut,
                  child: const Text('Sign out'),
                ),
              ] else ...[
                const SizedBox(
                  width: 28,
                  height: 28,
                  child: CircularProgressIndicator(strokeWidth: 3),
                ),
                const SizedBox(height: 16),
                const Text('Restoring your session…'),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
