import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'src/api/retry_policy.dart';
import 'src/auth/auth_controller.dart';
import 'src/common/screens/app_error_screen.dart';
import 'src/common/theme.dart';
import 'src/config/api_config.dart';
import 'src/router.dart';

void main() {
  // A missing base URL is a build misconfiguration, not a runtime fault, so
  // say so plainly instead of failing later with confusing 404s.
  if (ApiConfig.baseUrl.isEmpty) {
    runApp(
      const StartupErrorScreen(
        message:
            'No API address was supplied at build time. Run the app with '
            '--dart-define=API_BASE_URL=http://127.0.0.1:4000/api/v1',
      ),
    );
    return;
  }

  // Replace Flutter's red/grey error box with something a factory user can
  // act on. The framework still reports the error to the console.
  ErrorWidget.builder = (details) => AppErrorScreen(details: details);

  runApp(const ProviderScope(retry: retryRead, child: BismillahCrmApp()));
}

class BismillahCrmApp extends ConsumerStatefulWidget {
  const BismillahCrmApp({super.key});

  @override
  ConsumerState<BismillahCrmApp> createState() => _BismillahCrmAppState();
}

class _BismillahCrmAppState extends ConsumerState<BismillahCrmApp> {
  late final AppLifecycleListener _lifecycle;
  late final Timer _daily;

  void _renew() =>
      unawaited(ref.read(authControllerProvider.notifier).renewIfDue());

  @override
  void initState() {
    super.initState();
    // Renewing only at launch let a phone that is never restarted lapse.
    _lifecycle = AppLifecycleListener(onResume: _renew);
    _daily = Timer.periodic(const Duration(hours: 12), (_) => _renew());
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _daily.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MaterialApp.router(
    title: 'Bismillah Plastics CRM',
    debugShowCheckedModeBanner: false,
    routerConfig: ref.watch(routerProvider),
    theme: buildAppTheme(),
  );
}
