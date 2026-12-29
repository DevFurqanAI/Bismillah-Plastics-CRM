/// Business dates in the Asia/Karachi day, independent of the device timezone.
///
/// The server treats `YYYY-MM-DD` as a Pakistan business day. A phone set to
/// another timezone must not shift that day, so these helpers work from UTC and
/// apply the fixed PKT offset rather than using the device's local time.
class BusinessDate {
  const BusinessDate._();

  /// Pakistan Standard Time is UTC+5 year round; there is no daylight saving.
  static const _offset = Duration(hours: 5);

  /// Today's business date, e.g. "2026-12-26".
  static String today() => _format(_nowInKarachi());

  /// Accepts either form the API returns: the plain "2026-12-26" from
  /// SQL-computed rows, or the "2026-12-26T00:00:00.000Z" that ORM-backed
  /// records serialise to.
  static String parse(String? raw) {
    if (raw == null || raw.length < 10) return '';
    return raw.substring(0, 10);
  }

  /// "01 Jan 2027", how every date is shown, here and on the web (`showDay`).
  /// ISO dates are only for the server, sorting and file names.
  static String display(String? raw) {
    final iso = parse(raw);
    if (iso.isEmpty) return '—';
    final day = DateTime.tryParse(iso);
    return day == null ? iso : show(day);
  }

  static String show(DateTime day) =>
      '${day.day.toString().padLeft(2, '0')} '
      '${_months[day.month - 1]} ${day.year}';

  /// Reads a typed "1 Jan 2027", or "01/01/2027" with the day first.
  static DateTime? read(String? typed) {
    final match = RegExp(
      r'^(\d{1,2})[\s/.-]+([A-Za-z]{3,}|\d{1,2})[\s/.,-]+(\d{4})$',
    ).firstMatch((typed ?? '').trim());
    if (match == null) return null;
    final name = match[2]!.toLowerCase();
    final month =
        int.tryParse(name) ??
        _months.indexWhere((m) => m.toLowerCase() == name.substring(0, 3)) + 1;
    final day = DateTime(int.parse(match[3]!), month, int.parse(match[1]!));
    // 31 Feb would otherwise become a day in March.
    return month >= 1 && day.month == month && day.day == int.parse(match[1]!)
        ? day
        : null;
  }

  /// A calendar day for Flutter's date widgets, which compare local dates.
  static DateTime calendar(String iso) {
    final day = DateTime.tryParse(iso) ?? _nowInKarachi();
    return DateTime(day.year, day.month, day.day);
  }

  static String fromCalendar(DateTime day) => _format(day);

  /// "27 Dec 2026, 14:05" in Karachi, for when something was recorded.
  static String moment(DateTime when) {
    final local = when.toUtc().add(_offset);
    String two(int value) => value.toString().padLeft(2, '0');
    return '${show(local)}, ${two(local.hour)}:${two(local.minute)}';
  }

  static DateTime _nowInKarachi() => DateTime.now().toUtc().add(_offset);

  static String _format(DateTime date) =>
      '${date.year.toString().padLeft(4, '0')}-'
      '${date.month.toString().padLeft(2, '0')}-'
      '${date.day.toString().padLeft(2, '0')}';

  static const _months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];

  /// Inclusive range for a preset, computed on the business day. The server has
  /// no date presets, so the client resolves them to explicit from/to values.
  static DateRange rangeFor(DatePreset preset) {
    final now = _nowInKarachi();
    return switch (preset) {
      DatePreset.today => DateRange(_format(now), _format(now)),
      DatePreset.yesterday => DateRange(
        _format(now.subtract(const Duration(days: 1))),
        _format(now.subtract(const Duration(days: 1))),
      ),
      DatePreset.thisWeek => DateRange(
        // ISO week: Monday start.
        _format(now.subtract(Duration(days: now.weekday - 1))),
        _format(now),
      ),
      DatePreset.thisMonth => DateRange(
        _format(DateTime.utc(now.year, now.month, 1)),
        _format(now),
      ),
      DatePreset.thisYear => DateRange(
        _format(DateTime.utc(now.year, 1, 1)),
        _format(now),
      ),
    };
  }
}

enum DatePreset {
  today('Today'),
  yesterday('Yesterday'),
  thisWeek('This week'),
  thisMonth('This month'),
  thisYear('This year');

  const DatePreset(this.label);
  final String label;
}

/// The days a screen covers: a preset, which moves with the calendar, or two
/// chosen dates, which do not.
class Period {
  const Period(DatePreset this.preset) : _custom = null;
  const Period.custom(DateRange range) : preset = null, _custom = range;

  final DatePreset? preset;
  final DateRange? _custom;

  /// Worked out when asked, so "today" stays right past midnight.
  DateRange get range => _custom ?? BusinessDate.rangeFor(preset!);

  String get label => preset?.label ?? range.label;

  @override
  bool operator ==(Object other) =>
      other is Period && other.preset == preset && other._custom == _custom;

  @override
  int get hashCode => Object.hash(preset, _custom);
}

class DateRange {
  const DateRange(this.from, this.to);

  final String from;
  final String to;

  String get label => from == to
      ? BusinessDate.display(from)
      : '${BusinessDate.display(from)} to ${BusinessDate.display(to)}';

  @override
  bool operator ==(Object other) =>
      other is DateRange && other.from == from && other.to == to;

  @override
  int get hashCode => Object.hash(from, to);
}
