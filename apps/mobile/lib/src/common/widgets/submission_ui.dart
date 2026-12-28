import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../api/api_exception.dart';
import '../../api/submission.dart';
import '../after_posting.dart';
import '../business_date.dart';
import 'async_view.dart';

/// What to say when the phone refused to store an unconfirmed entry.
const notKept =
    'This phone could not store the entry, so it is forgotten if the app '
    'closes. Try again now. If the app does close, look for the entry in the '
    'CRM before entering it again: it may already be saved.';

/// Sends a posting and stays with it until its result is known or the user
/// chooses to settle it later.
///
/// While the result is unknown the form beneath cannot be touched: a changed
/// form sent again would be a second posting. If the user leaves it for later,
/// callers must close their form for the same reason.
Future<SubmissionOutcome> submitPosting(
  BuildContext context,
  WidgetRef ref, {
  required String path,
  required Map<String, dynamic> body,
  required String label,
}) async {
  final submissions = ref.read(submissionsProvider.notifier);
  var outcome = await submissions.send(path: path, body: body, label: label);
  while (outcome is SubmissionUnresolved) {
    // Signed out: the router is already leaving, and the entry will be waiting.
    if (outcome.failure.isUnauthorized || !context.mounted) break;
    // Read once: the dialog may be redrawn while closing, after a new outcome.
    final reason = outcome.failure.message;
    final kept = outcome.keptOnDevice;
    final again = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (dialog) => PopScope(
        canPop: false,
        child: AlertDialog(
          title: const Text('Not confirmed'),
          content: Text(
            '$reason\n\n'
            '$label may or may not have been saved. Trying again is safe: it '
            'will not be recorded twice.'
            '${kept ? '' : '\n\n$notKept'}',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialog, false),
              child: Text(kept ? 'Leave for later' : 'Close'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(dialog, true),
              child: const Text('Try again'),
            ),
          ],
        ),
      ),
    );
    if (again != true) break;
    outcome = await submissions.retry(outcome.pending);
  }
  if (outcome is SubmissionSaved && context.mounted) refreshAfterPosting(ref);
  return outcome;
}

/// The usual end of a posting made from a record's own screen: say what
/// happened. Returns true when it was saved.
bool reportPosting(
  BuildContext context,
  SubmissionOutcome outcome,
  String saved,
) {
  switch (outcome) {
    case SubmissionSaved():
      showSuccess(context, saved);
      return true;
    case SubmissionRejected(:final failure):
      showApiError(context, failure);
    case SubmissionUnresolved(:final keptOnDevice):
      showSuccess(
        context,
        keptOnDevice
            ? 'Kept under Unconfirmed entries.'
            : 'Not confirmed. Keep the app open and finish it under '
                  'Unconfirmed entries.',
      );
  }
  return false;
}

/// Shown on every main screen while something is unsettled.
class UnconfirmedBanner extends ConsumerWidget {
  const UnconfirmedBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final count = ref.watch(submissionsProvider).length;
    if (count == 0) return const SizedBox.shrink();
    final scheme = Theme.of(context).colorScheme;
    return Material(
      color: scheme.errorContainer,
      child: ListTile(
        dense: true,
        leading: Icon(Icons.sync_problem, color: scheme.onErrorContainer),
        title: Text(
          count == 1
              ? '1 entry is not confirmed'
              : '$count entries are not confirmed',
          style: TextStyle(color: scheme.onErrorContainer),
        ),
        subtitle: ref.read(submissionsProvider.notifier).keptOnDevice
            ? null
            : Text(
                'Forgotten if the app closes',
                style: TextStyle(color: scheme.onErrorContainer),
              ),
        trailing: Icon(Icons.chevron_right, color: scheme.onErrorContainer),
        onTap: () => context.push('/unconfirmed'),
      ),
    );
  }
}

/// Everything sent without a known result, to finish or put aside.
class UnconfirmedScreen extends ConsumerStatefulWidget {
  const UnconfirmedScreen({super.key});

  @override
  ConsumerState<UnconfirmedScreen> createState() => _UnconfirmedScreenState();
}

class _UnconfirmedScreenState extends ConsumerState<UnconfirmedScreen> {
  bool _busy = false;

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
    } on ApiException catch (failure) {
      if (mounted) showApiError(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _finish(PendingSubmission item) => _run(() async {
    final outcome = await ref.read(submissionsProvider.notifier).retry(item);
    if (!mounted) return;
    switch (outcome) {
      case SubmissionSaved():
        refreshAfterPosting(ref);
        showSuccess(context, '${item.label} is saved.');
      case SubmissionRejected(:final failure):
        showApiError(
          context,
          ApiException.local('${item.label} was not saved. ${failure.message}'),
        );
      case SubmissionUnresolved(:final failure):
        showApiError(context, failure);
    }
  });

  Future<void> _discard(PendingSubmission item) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Discard this entry?'),
        content: Text(
          '${item.label} is removed only if the CRM has no record of it. You '
          'would then have to enter it again.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog, false),
            child: const Text('Keep'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: const Text('Discard'),
          ),
        ],
      ),
    );
    if (sure != true) return;
    await _run(() async {
      final gone = await ref.read(submissionsProvider.notifier).discard(item);
      if (!mounted) return;
      if (!gone) refreshAfterPosting(ref);
      showSuccess(
        context,
        gone ? 'Entry discarded.' : '${item.label} had already been saved.',
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final items = ref.watch(submissionsProvider);
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Unconfirmed entries')),
      body: items.isEmpty
          ? const EmptyState(
              icon: Icons.check_circle_outline,
              title: 'Everything is confirmed',
              message: 'Nothing is waiting to be sent.',
            )
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Text(
                  'The connection was lost before the CRM answered. Finish each '
                  'entry when you are connected; one that was already saved '
                  'will not be saved again.',
                  style: theme.textTheme.bodySmall,
                ),
                if (!ref.read(submissionsProvider.notifier).keptOnDevice) ...[
                  const SizedBox(height: 12),
                  Text(
                    notKept,
                    style: TextStyle(color: theme.colorScheme.error),
                  ),
                ],
                const SizedBox(height: 12),
                for (final item in items)
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(item.label, style: theme.textTheme.titleSmall),
                          const SizedBox(height: 4),
                          Text(
                            'Entered ${BusinessDate.moment(item.createdAt)}',
                            style: theme.textTheme.bodySmall,
                          ),
                          const SizedBox(height: 8),
                          OverflowBar(
                            alignment: MainAxisAlignment.end,
                            spacing: 8,
                            children: [
                              TextButton(
                                onPressed: _busy ? null : () => _discard(item),
                                child: const Text('Discard'),
                              ),
                              FilledButton(
                                onPressed: _busy ? null : () => _finish(item),
                                child: const Text('Finish'),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
    );
  }
}
