import 'package:flutter/material.dart';

/// The official Bismillah Plastics emblem, shared with the web workspace.
class BrandEmblem extends StatelessWidget {
  const BrandEmblem({super.key, this.size = 96});

  final double size;

  @override
  Widget build(BuildContext context) {
    return Image.asset(
      'assets/brand/emblem.png',
      width: size,
      height: size,
      fit: BoxFit.contain,
      // The source artwork is large; let the engine decode at display size.
      cacheWidth: (size * MediaQuery.devicePixelRatioOf(context)).round(),
      semanticLabel: 'Bismillah Plastics official emblem',
    );
  }
}

/// Emblem above the business name, for the sign-in and splash screens.
class BrandHeader extends StatelessWidget {
  const BrandHeader({
    super.key,
    this.subtitle = 'Factory CRM',
    this.size = 110,
  });

  final String subtitle;
  final double size;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      children: [
        BrandEmblem(size: size),
        const SizedBox(height: 12),
        Text(
          'Bismillah Plastics',
          style: theme.textTheme.headlineSmall?.copyWith(
            fontWeight: FontWeight.w600,
          ),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 2),
        Text(
          subtitle,
          style: theme.textTheme.bodyMedium?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
          ),
          textAlign: TextAlign.center,
        ),
      ],
    );
  }
}
