import 'package:flutter/material.dart';

/// Confirms before a back gesture throws away unsaved edits.
///
/// The web workspace marks dirty forms and intercepts its Back control; on a
/// phone the equivalent is constant — a swipe from the screen edge, the system
/// back button, the app bar arrow — and until now every one of them silently
/// discarded a half-entered invoice.
///
/// `canPop` is always false and the decision is made in the callback, on
/// purpose. Reading dirtiness at build time would go stale: text fields manage
/// their own controllers and do not rebuild this widget as they are typed into,
/// so a `canPop` computed from them would describe the form as it was, not as
/// it is. The cost is Android's predictive-back animation on form screens only,
/// which is a fair trade for not losing an hour of entry.
///
/// Saving stays unaffected: a successful submit sets its own flag and pops
/// imperatively with [Navigator.pop], which does not consult this widget.
class UnsavedChangesGuard extends StatelessWidget {
  const UnsavedChangesGuard({
    super.key,
    required this.hasChanges,
    required this.child,
    this.message,
  });

  /// Evaluated at the moment of the pop, never cached.
  final bool Function() hasChanges;
  final Widget child;
  final String? message;

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, result) async {
        if (didPop) return;
        final navigator = Navigator.of(context);
        if (!hasChanges()) {
          navigator.pop();
          return;
        }
        final discard = await confirmDiscard(context, message: message);
        if (discard) navigator.pop();
      },
      child: child,
    );
  }
}

/// Asks whether to abandon unsaved edits. Returns true to leave.
///
/// Worded the same way as the web dialog so the two clients do not disagree
/// about what the buttons mean.
Future<bool> confirmDiscard(BuildContext context, {String? message}) async {
  final discard = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: const Text('Discard unsaved changes?'),
      content: Text(message ?? 'Your changes on this form will be lost.'),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, false),
          child: const Text('Keep editing'),
        ),
        FilledButton(
          style: FilledButton.styleFrom(
            backgroundColor: Theme.of(context).colorScheme.error,
          ),
          onPressed: () => Navigator.pop(context, true),
          child: const Text('Discard'),
        ),
      ],
    ),
  );
  return discard ?? false;
}
