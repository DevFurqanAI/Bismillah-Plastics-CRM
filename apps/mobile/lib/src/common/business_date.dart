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

  /// The display form, which is the ISO date itself.
  ///
  /// The web workspace shows business dates as `YYYY-MM-DD` everywhere (its
  /// `isoDay` helper), so this app does the same rather than inventing a
  /// friendlier format that would read differently on the two clients.
  static String display(String? raw) {
    final iso = parse(raw);
    return iso.isEmpty ? '—' : iso;
  }

  /// "26 Dec 2026", for the few places a long form genuinely helps, such as a
  /// date picker's current selection.
  static String long(String? raw) {
    final iso = parse(raw);
    if (iso.isEmpty) return '—';
    final parts = iso.split('-');
    if (parts.length != 3) return iso;
    final month = int.tryParse(parts[1]) ?? 0;
    if (month < 1 || month > 12) return iso;
    return '${parts[2]} ${_months[month - 1]} ${parts[0]}';
  }

  /// A calendar day for Flutter's date widgets, which compare local dates.
  static DateTime calendar(String iso) {
    final day = DateTime.tryParse(iso) ?? _nowInKarachi();
    return DateTime(day.year, day.month, day.day);
  }

  static String fromCalendar(DateTime day) => _format(day);

  /// "2026-12-27 14:05" in Karachi, for when something was recorded.
  static String moment(DateTime when) {
    final local = when.toUtc().add(_offset);
    String two(int value) => value.toString().padLeft(2, '0');
    return '${_format(local)} ${two(local.hour)}:${two(local.minute)}';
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

  String get label => from == to ? from : '$from to $to';

  @override
  bool operator ==(Object other) =>
      other is DateRange && other.from == from && other.to == to;

  @override
  int get hashCode => Object.hash(from, to);
}
