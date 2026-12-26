import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

/// Last-resort screen for an unexpected failure while building the UI.
///
/// Flutter's default is a red error box in debug and a grey rectangle in
/// release, neither of which tells a factory user anything or offers a way
/// out. This replaces it with something recoverable.
class AppErrorScreen extends StatelessWidget {
  const AppErrorScreen({super.key, required this.details, this.onRestart});

  final FlutterErrorDetails details;
  final VoidCallback? onRestart;

  @override
  Widget build(BuildContext context) {
    // May be rendered outside a MaterialApp, so it cannot assume a Theme.
    return Material(
      color: const Color(0xFFF7F9F7),
      child: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(
                  Icons.report_problem_outlined,
                  size: 52,
                  color: Color(0xFF8A6D0B),
                ),
                const SizedBox(height: 18),
                const Text(
                  'Something went wrong on this screen',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 10),
                const Text(
                  'No business data was changed by this problem. Go back and '
                  'try again. If a save was in progress, check the record '
                  'before repeating it.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 13, color: Color(0xFF5A5A63)),
                ),
                const SizedBox(height: 24),
                if (onRestart != null)
                  FilledButton(
                    onPressed: onRestart,
                    child: const Text('Return to dashboard'),
                  ),
                // The exception text is useful while developing but meaningless
                // and alarming to a factory user, so it is debug-only.
                if (kDebugMode) ...[
                  const SizedBox(height: 24),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: const Color(0xFFEDEEF4),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(
                      '${details.exception}',
                      style: const TextStyle(
                        fontFamily: 'monospace',
                        fontSize: 11,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Shown when the app cannot start at all — for example a missing
/// API_BASE_URL. There is no router or provider scope at this point.
class StartupErrorScreen extends StatelessWidget {
  const StartupErrorScreen({super.key, required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      home: Material(
        color: const Color(0xFFF7F9F7),
        child: SafeArea(
          child: Center(
            child: Padding(
              padding: const EdgeInsets.all(28),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(
                    Icons.settings_outlined,
                    size: 52,
                    color: Color(0xFF6A6A76),
                  ),
                  const SizedBox(height: 18),
                  const Text(
                    'The app is not configured',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    message,
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: 13,
                      color: Color(0xFF5A5A63),
                    ),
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
