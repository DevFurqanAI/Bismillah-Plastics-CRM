import 'package:flutter/material.dart';

import '../../api/api_exception.dart';

/// Standard loading / error / empty rendering so every screen behaves the same.
class AsyncView<T> extends StatelessWidget {
  const AsyncView({
    super.key,
    required this.value,
    required this.builder,
    this.onRetry,
    this.isEmpty,
    this.emptyTitle = 'Nothing here yet',
    this.emptyMessage,
    this.emptyIcon = Icons.inbox_outlined,
  });

  final AsyncValueLike<T> value;
  final Widget Function(T data) builder;
  final VoidCallback? onRetry;

  /// Lets a screen declare what "empty" means for its own data.
  final bool Function(T data)? isEmpty;
  final String emptyTitle;
  final String? emptyMessage;
  final IconData emptyIcon;

  @override
  Widget build(BuildContext context) {
    if (value.isLoading && !value.hasData) {
      return const Center(child: CircularProgressIndicator());
    }
    if (value.error != null && !value.hasData) {
      return ErrorState(error: value.error!, onRetry: onRetry);
    }
    final data = value.data as T;
    if (isEmpty?.call(data) ?? false) {
      return EmptyState(
        title: emptyTitle,
        message: emptyMessage,
        icon: emptyIcon,
      );
    }
    return builder(data);
  }
}

/// Minimal view of an AsyncValue, so these widgets stay usable from anywhere
/// without depending on Riverpod's type directly.
class AsyncValueLike<T> {
  const AsyncValueLike({
    required this.isLoading,
    required this.hasData,
    this.data,
    this.error,
  });

  final bool isLoading;
  final bool hasData;
  final T? data;
  final Object? error;
}

class ErrorState extends StatelessWidget {
  const ErrorState({super.key, required this.error, this.onRetry});

  final Object error;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final failure = error is ApiException ? error as ApiException : null;
    final message = failure?.message ?? 'Something went wrong.';
    // A business conflict or permission problem will not fix itself on retry.
    final retryable =
        failure == null || !(failure.isConflict || failure.statusCode == 403);

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(32),
      children: [
        const SizedBox(height: 40),
        Icon(
          failure?.isNetworkFailure ?? false
              ? Icons.cloud_off_outlined
              : Icons.error_outline,
          size: 48,
          color: theme.colorScheme.onSurfaceVariant,
        ),
        const SizedBox(height: 16),
        Text(
          message,
          textAlign: TextAlign.center,
          style: theme.textTheme.bodyLarge,
        ),
        if (onRetry != null && retryable) ...[
          const SizedBox(height: 20),
          Center(
            child: FilledButton.tonal(
              onPressed: onRetry,
              child: const Text('Try again'),
            ),
          ),
        ],
      ],
    );
  }
}

class EmptyState extends StatelessWidget {
  const EmptyState({
    super.key,
    required this.title,
    this.message,
    this.icon = Icons.inbox_outlined,
    this.action,
  });

  final String title;
  final String? message;
  final IconData icon;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(32),
      children: [
        const SizedBox(height: 56),
        Icon(icon, size: 48, color: theme.colorScheme.onSurfaceVariant),
        const SizedBox(height: 16),
        Text(
          title,
          textAlign: TextAlign.center,
          style: theme.textTheme.titleMedium,
        ),
        if (message != null) ...[
          const SizedBox(height: 8),
          Text(
            message!,
            textAlign: TextAlign.center,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ],
        if (action != null) ...[
          const SizedBox(height: 20),
          Center(child: action!),
        ],
      ],
    );
  }
}

/// Shows an API failure as a snackbar, using the server's own safe message.
void showApiError(BuildContext context, Object error) {
  final message = error is ApiException
      ? error.message
      : 'Something went wrong. Try again.';
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: Theme.of(context).colorScheme.error,
      ),
    );
}

void showSuccess(BuildContext context, String message) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message)));
}
