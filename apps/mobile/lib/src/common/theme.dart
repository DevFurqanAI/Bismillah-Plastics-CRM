import 'package:flutter/material.dart';

/// The web workspace's design tokens, copied from apps/web/src/styles/globals.css.
///
/// These are deliberately literal rather than generated from a seed colour: a
/// Material seed palette produces different greens and greys, and the point is
/// that a user moving between the web workspace and this app sees the same
/// product.
class BrandColors {
  const BrandColors._();

  static const ink = Color(0xFF242931);
  static const muted = Color(0xFF596372);
  static const line = Color(0xFFDFE5EA);
  static const lineStrong = Color(0xFFCCD6DF);
  static const canvas = Color(0xFFF3F5F8);
  static const sidebar = Color(0xFFEDF0F4);
  static const surface = Color(0xFFFFFFFF);
  static const subtle = Color(0xFFF7F9FB);

  static const accent = Color(0xFF166534);
  static const accentHover = Color(0xFF105027);
  static const accentInk = Color(0xFF174F30);
  static const accentTint = Color(0xFFEAF5EE);

  static const danger = Color(0xFFA62531);
  static const dangerTint = Color(0xFFFCECEF);
  static const warning = Color(0xFF80550B);
  static const warningTint = Color(0xFFFFF3DC);
  static const info = Color(0xFF2453A0);
  static const infoTint = Color(0xFFE9F1FF);

  /// --radius and --card-radius.
  static const radius = 9.0;
  static const cardRadius = 16.0;
}

/// Tabular figures, matching the web's `font-feature-settings:"tnum" 1`, so
/// columns of money line up instead of jittering per digit.
const tabularFigures = [FontFeature.tabularFigures()];

ThemeData buildAppTheme() {
  const scheme = ColorScheme.light(
    primary: BrandColors.accent,
    onPrimary: Colors.white,
    primaryContainer: BrandColors.accentTint,
    onPrimaryContainer: BrandColors.accentInk,
    secondary: BrandColors.accent,
    onSecondary: Colors.white,
    secondaryContainer: BrandColors.accentTint,
    onSecondaryContainer: BrandColors.accentInk,
    tertiary: BrandColors.info,
    onTertiary: Colors.white,
    tertiaryContainer: BrandColors.infoTint,
    onTertiaryContainer: BrandColors.info,
    error: BrandColors.danger,
    onError: Colors.white,
    errorContainer: BrandColors.dangerTint,
    onErrorContainer: BrandColors.danger,
    surface: BrandColors.surface,
    onSurface: BrandColors.ink,
    onSurfaceVariant: BrandColors.muted,
    surfaceContainerLowest: Colors.white,
    surfaceContainerLow: BrandColors.subtle,
    surfaceContainer: BrandColors.canvas,
    surfaceContainerHigh: BrandColors.sidebar,
    surfaceContainerHighest: BrandColors.sidebar,
    outline: BrandColors.lineStrong,
    outlineVariant: BrandColors.line,
  );

  final base = ThemeData(colorScheme: scheme, useMaterial3: true);

  return base.copyWith(
    scaffoldBackgroundColor: BrandColors.canvas,
    // The web uses Inter with a system fallback; Roboto is the closest
    // always-available match rather than shipping a font file.
    textTheme: base.textTheme.apply(
      bodyColor: BrandColors.ink,
      displayColor: BrandColors.ink,
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: BrandColors.surface,
      foregroundColor: BrandColors.ink,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0.5,
      centerTitle: false,
    ),
    cardTheme: CardThemeData(
      color: BrandColors.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(BrandColors.cardRadius),
        side: const BorderSide(color: BrandColors.line),
      ),
      margin: EdgeInsets.zero,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: BrandColors.surface,
      border: _inputBorder(BrandColors.line),
      enabledBorder: _inputBorder(BrandColors.line),
      focusedBorder: _inputBorder(BrandColors.accent, width: 1.6),
      errorBorder: _inputBorder(BrandColors.danger),
      focusedErrorBorder: _inputBorder(BrandColors.danger, width: 1.6),
      labelStyle: const TextStyle(color: BrandColors.muted),
      helperMaxLines: 3,
      errorMaxLines: 3,
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: BrandColors.accent,
        foregroundColor: Colors.white,
        disabledBackgroundColor: BrandColors.lineStrong,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(BrandColors.radius),
        ),
        textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: BrandColors.ink,
        side: const BorderSide(color: BrandColors.lineStrong),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(BrandColors.radius),
        ),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(foregroundColor: BrandColors.accentInk),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: BrandColors.subtle,
      selectedColor: BrandColors.accentTint,
      side: const BorderSide(color: BrandColors.line),
      labelStyle: const TextStyle(fontSize: 13, color: BrandColors.ink),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(BrandColors.radius),
      ),
    ),
    dividerTheme: const DividerThemeData(color: BrandColors.line, space: 1),
    listTileTheme: const ListTileThemeData(
      iconColor: BrandColors.muted,
      textColor: BrandColors.ink,
    ),
    drawerTheme: const DrawerThemeData(
      backgroundColor: BrandColors.sidebar,
      surfaceTintColor: Colors.transparent,
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: BrandColors.ink,
      contentTextStyle: const TextStyle(color: Colors.white),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(BrandColors.radius),
      ),
    ),
    floatingActionButtonTheme: const FloatingActionButtonThemeData(
      backgroundColor: BrandColors.accent,
      foregroundColor: Colors.white,
    ),
    progressIndicatorTheme: const ProgressIndicatorThemeData(
      color: BrandColors.accent,
    ),
  );
}

OutlineInputBorder _inputBorder(Color color, {double width = 1}) =>
    OutlineInputBorder(
      borderRadius: BorderRadius.circular(BrandColors.radius),
      borderSide: BorderSide(color: color, width: width),
    );

/// The web's status pill: a tinted background with matching ink.
enum StatusTone {
  neutral(BrandColors.subtle, BrandColors.muted),
  success(BrandColors.accentTint, BrandColors.accentInk),
  danger(BrandColors.dangerTint, BrandColors.danger),
  warning(BrandColors.warningTint, BrandColors.warning),
  info(BrandColors.infoTint, BrandColors.info);

  const StatusTone(this.background, this.ink);

  final Color background;
  final Color ink;
}

/// Matches the web's `<Status tone>` pill.
class StatusPill extends StatelessWidget {
  const StatusPill(this.label, {super.key, this.tone = StatusTone.neutral});

  final String label;
  final StatusTone tone;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
    decoration: BoxDecoration(
      color: tone.background,
      borderRadius: BorderRadius.circular(999),
    ),
    child: Text(
      label,
      style: TextStyle(
        fontSize: 11.5,
        height: 1.1,
        fontWeight: FontWeight.w600,
        color: tone.ink,
      ),
    ),
  );
}

/// Tone for a document status word, matching how the web colours them.
StatusTone toneForStatus(String label) => switch (label) {
  'Paid' || 'Settled' => StatusTone.success,
  'Cancelled' || 'Reversed' || 'Reversal' => StatusTone.danger,
  'Partially paid' || 'Draft' => StatusTone.warning,
  _ => StatusTone.neutral,
};
