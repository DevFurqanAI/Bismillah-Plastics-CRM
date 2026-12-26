import 'package:decimal/decimal.dart';

/// Parsing and formatting for the API's monetary values.
///
/// All amounts cross the wire as exact decimal strings in PKR. They are **not**
/// normalised: values from the ORM are trimmed ("450", "310.5") while values
/// computed in SQL keep two decimals ("5200.00", "-2000.00"). Both forms mean
/// the same amount, so always parse to [Decimal] and never compare the strings
/// or run them through `double`.
class Money {
  const Money._();

  /// Groups thousands and pads to two decimals, working on the decimal string
  /// rather than a double.
  ///
  /// This mirrors `formatPkr` in apps/web/src/features/masters/master-model.ts
  /// exactly, so the same amount reads identically in both apps. Going via
  /// `double` would be the very mistake the money handling exists to avoid.
  static String _group(String value) {
    final negative = value.startsWith('-');
    final unsigned = negative ? value.substring(1) : value;
    final parts = unsigned.split('.');
    final whole = parts.first.isEmpty ? '0' : parts.first;
    final fraction = (parts.length > 1 ? parts[1] : '').padRight(2, '0');

    final buffer = StringBuffer();
    for (var index = 0; index < whole.length; index++) {
      if (index > 0 && (whole.length - index) % 3 == 0) buffer.write(',');
      buffer.write(whole[index]);
    }
    // More than two decimals never occurs from this API, but truncating is
    // safer than rounding a money value.
    return '${negative ? '-' : ''}$buffer.${fraction.substring(0, 2)}';
  }

  /// Parses an API amount. Returns zero for null or unparseable input rather
  /// than throwing, so one malformed field cannot blank an entire screen.
  static Decimal parse(String? raw) {
    if (raw == null || raw.isEmpty) return Decimal.zero;
    return Decimal.tryParse(raw) ?? Decimal.zero;
  }

  /// Parses an optional amount, preserving null. The API returns null for
  /// figures it cannot compute honestly — show "unavailable", never zero.
  static Decimal? parseNullable(String? raw) {
    if (raw == null || raw.isEmpty) return null;
    return Decimal.tryParse(raw);
  }

  /// "PKR 5,200.00" — identical to the web workspace. The web shows
  /// "Unavailable" for a null amount, so this does too.
  static String format(Decimal? amount, {String unavailable = 'Unavailable'}) {
    if (amount == null) return unavailable;
    return 'PKR ${_group(amount.toString())}';
  }

  /// "5,200.00" without the currency prefix, for dense lists.
  static String formatPlain(Decimal? amount, {String unavailable = '—'}) {
    if (amount == null) return unavailable;
    return _group(amount.toString());
  }

  /// Full precision with the currency prefix. Dashboard tiles used to
  /// abbreviate to "5.2K", but that hides the figure a factory owner is
  /// actually checking, and the web never abbreviates.
  static String formatCompact(
    Decimal? amount, {
    String unavailable = 'Unavailable',
  }) => format(amount, unavailable: unavailable);

  /// Formats for sending back to the API: a plain decimal string with no
  /// separators, matching `^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$`.
  static String toRequest(Decimal amount) => amount.toStringAsFixed(2);
}
