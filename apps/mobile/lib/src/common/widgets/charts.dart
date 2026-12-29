import 'dart:math' as math;

import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart' hide TextDirection;

import '../business_date.dart';
import '../theme.dart';

/// The web workspace's charts, copied from apps/web/src/features/erp/Charts.tsx.
///
/// Amounts are printed from their exact decimals; doubles only place marks. A
/// null is a figure the server could not work out: a gap, never zero.
class ChartInk {
  const ChartInk._();

  static const sales = Color(0xFF1F8F55);
  static const profit = sales;
  static const purchases = Color(0xFF2F6FD0);
  static const production = purchases;
  static const cogs = purchases;
  static const expenses = Color(0xFFE07B1A);
  static const loss = Color(0xFF8A63D2);
  static const negative = Color(0xFFC0392F);
}

class ChartMark {
  const ChartMark(this.label, this.color);

  final String label;
  final Color color;
}

class ChartPoint {
  const ChartPoint(this.date, this.values);

  final String date;
  final List<Decimal?> values;
}

typedef AmountFormat = String Function(Decimal? amount);

/// Round steps that cover the data, always including zero.
List<double> axisTicks(double low, double high) {
  final bottom = math.min(low, 0.0), top = math.max(high, 0.0);
  final rough = (top == bottom ? 1.0 : top - bottom) / 4;
  final power = math.pow(10, (math.log(rough) / math.ln10).floor()).toDouble();
  final size = [1.0, 2.0, 2.5, 5.0, 10.0]
      .map((n) => n * power)
      .firstWhere((n) => n >= rough, orElse: () => 10 * power);
  final from = (bottom / size).floor();
  final to = math.max((top / size).ceil(), from + 1);
  return [for (var i = from; i <= to; i++) i * size];
}

/// A titled card, as every chart sits in.
class ChartCard extends StatelessWidget {
  const ChartCard({super.key, required this.title, required this.child});

  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) => Card(
    margin: EdgeInsets.zero,
    child: Padding(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            title,
            style: Theme.of(context).textTheme.titleSmall
                ?.copyWith(fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 10),
          child,
        ],
      ),
    ),
  );
}

class ChartEmpty extends StatelessWidget {
  const ChartEmpty(this.message, {super.key});

  final String message;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 24),
    child: Text(
      message,
      textAlign: TextAlign.center,
      style: const TextStyle(color: BrandColors.muted, fontSize: 13),
    ),
  );
}

/// An amount at the end of a row. With large text on a small screen it shrinks
/// to fit, because a cut-off amount reads as a different amount.
class _Figure extends StatelessWidget {
  const _Figure(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => ConstrainedBox(
    constraints: BoxConstraints(
      maxWidth: MediaQuery.sizeOf(context).width * .5,
    ),
    child: FittedBox(
      fit: BoxFit.scaleDown,
      alignment: Alignment.centerRight,
      child: Text(
        text,
        style: const TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.w600,
          fontFeatures: tabularFigures,
        ),
      ),
    ),
  );
}

class _Key extends StatelessWidget {
  const _Key(this.color);

  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    width: 10,
    height: 10,
    decoration: BoxDecoration(
      color: color,
      borderRadius: BorderRadius.circular(3),
    ),
  );
}

/// Bars side by side per day or month, or one line when [line] is set.
///
/// Each entry of [stacks] is one bar made of its parts, and every point lists
/// those parts in the same order. Touch a step to read its exact figures.
class TimeChart extends StatefulWidget {
  const TimeChart({
    super.key,
    required this.points,
    required this.stacks,
    required this.monthly,
    required this.format,
    required this.empty,
    this.bySign = false,
    this.line = false,
  });

  final List<ChartPoint> points;
  final List<List<ChartMark>> stacks;
  final bool monthly;
  final AmountFormat format;
  final String empty;

  /// Turns figures below zero red.
  final bool bySign;
  final bool line;

  @override
  State<TimeChart> createState() => _TimeChartState();
}

class _TimeChartState extends State<TimeChart> {
  int? _touched;

  @override
  void didUpdateWidget(TimeChart old) {
    super.didUpdateWidget(old);
    if (old.points.length != widget.points.length) _touched = null;
  }

  /// "Dec 2026" or "01 Dec 2026"; the axis leaves the year of a day out.
  String _name(String date) => widget.monthly
      ? BusinessDate.display(date).substring(3)
      : BusinessDate.display(date);

  @override
  Widget build(BuildContext context) {
    final points = widget.points;
    if (!points.any(
      (p) => p.values.any((v) => v == null || v != Decimal.zero),
    )) {
      return ChartEmpty(widget.empty);
    }
    final marks = [for (final stack in widget.stacks) ...stack];
    // Something is always spelled out, so the figures need no discovering.
    final active = _touched ?? points.length - 1;
    final shown = points[active];
    final scaler = MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.4);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        LayoutBuilder(
          builder: (context, box) {
            void touch(Offset at) {
              final band =
                  (box.maxWidth - _ChartPainter.left - _ChartPainter.right) /
                  points.length;
              setState(
                () => _touched = ((at.dx - _ChartPainter.left) / band)
                    .floor()
                    .clamp(0, points.length - 1),
              );
            }

            return Semantics(
              label:
                  '${marks.map((m) => m.label).join(', ')} by '
                  '${widget.monthly ? 'month' : 'day'}',
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTapDown: (d) => touch(d.localPosition),
                onHorizontalDragUpdate: (d) => touch(d.localPosition),
                child: CustomPaint(
                  size: Size(box.maxWidth, 200),
                  painter: _ChartPainter(
                    points: points,
                    stacks: widget.stacks,
                    names: [
                      for (final p in points)
                        widget.monthly
                            ? _name(p.date)
                            : _name(p.date).substring(0, 6),
                    ],
                    active: active,
                    bySign: widget.bySign,
                    line: widget.line,
                    scaler: scaler,
                  ),
                ),
              ),
            );
          },
        ),
        const SizedBox(height: 8),
        Text(
          _name(shown.date),
          style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
        ),
        for (final (i, mark) in marks.indexed)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Row(
              children: [
                _Key(
                  widget.bySign &&
                          (shown.values[i] ?? Decimal.zero) < Decimal.zero
                      ? ChartInk.negative
                      : mark.color,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    mark.label,
                    style: const TextStyle(
                      fontSize: 13,
                      color: BrandColors.muted,
                    ),
                  ),
                ),
                _Figure(widget.format(shown.values[i])),
              ],
            ),
          ),
      ],
    );
  }
}

class _ChartPainter extends CustomPainter {
  _ChartPainter({
    required this.points,
    required this.stacks,
    required this.names,
    required this.active,
    required this.bySign,
    required this.line,
    required this.scaler,
  });

  static const left = 46.0, right = 6.0, top = 8.0, bottom = 24.0;
  static final _compact = NumberFormat.compact(locale: 'en');

  final List<ChartPoint> points;
  final List<List<ChartMark>> stacks;
  final List<String> names;
  final int active;
  final bool bySign;
  final bool line;
  final TextScaler scaler;

  TextPainter _text(String text) => TextPainter(
    text: TextSpan(
      text: text,
      style: const TextStyle(fontSize: 10.5, color: BrandColors.muted),
    ),
    textDirection: TextDirection.ltr,
    textScaler: scaler,
  )..layout();

  @override
  void paint(Canvas canvas, Size size) {
    // From and to of every part. What falls below zero stacks downwards.
    final bars = <List<List<(double, double, Color)>>>[];
    var low = 0.0, high = 0.0;
    for (final point in points) {
      var k = 0;
      bars.add([
        for (final stack in stacks)
          () {
            var up = 0.0, down = 0.0;
            return [
              for (final mark in stack)
                () {
                  final n = point.values[k++]?.toDouble() ?? 0;
                  final from = n < 0 ? down : up, to = from + n;
                  if (n < 0) {
                    down = to;
                  } else {
                    up = to;
                  }
                  low = math.min(low, to);
                  high = math.max(high, to);
                  return (
                    from,
                    to,
                    bySign && n < 0 ? ChartInk.negative : mark.color,
                  );
                }(),
            ];
          }(),
      ]);
    }

    final ticks = axisTicks(low, high);
    final plot = size.height - top - bottom;
    double y(double n) =>
        top + plot * (1 - (n - ticks.first) / (ticks.last - ticks.first));
    final band = (size.width - left - right) / points.length;
    double x(int i) => left + band * (i + .5);

    for (final tick in ticks) {
      canvas.drawLine(
        Offset(left, y(tick)),
        Offset(size.width - right, y(tick)),
        Paint()..color = tick == 0 ? const Color(0xFFAEB9C4) : BrandColors.line,
      );
      final label = _text(_compact.format(tick));
      label.paint(
        canvas,
        Offset(left - 6 - label.width, y(tick) - label.height / 2),
      );
    }
    final every = math.max(
      1,
      (points.length * scaler.scale(56) / (size.width - left)).ceil(),
    );
    for (var i = 0; i < points.length; i += every) {
      final label = _text(names[i]);
      label.paint(
        canvas,
        Offset(
          (x(i) - label.width / 2).clamp(0, size.width - label.width),
          size.height - bottom + 6,
        ),
      );
    }

    if (line) {
      final color = stacks.first.first.color;
      final path = Path()..moveTo(x(0), y(bars.first.first.first.$2));
      for (var i = 1; i < bars.length; i++) {
        path.lineTo(x(i), y(bars[i].first.first.$2));
      }
      canvas.drawPath(
        Path.from(path)
          ..lineTo(x(bars.length - 1), y(0))
          ..lineTo(x(0), y(0))
          ..close(),
        Paint()..color = color.withValues(alpha: .12),
      );
      canvas.drawPath(
        path,
        Paint()
          ..color = color
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..strokeJoin = StrokeJoin.round,
      );
      final dot = Offset(x(active), y(bars[active].first.first.$2));
      canvas.drawCircle(dot, 6, Paint()..color = Colors.white);
      canvas.drawCircle(dot, 4, Paint()..color = color);
      return;
    }

    final gap = band > 14 ? 2.0 : 1.0;
    final width = ((band * .76 - gap * (stacks.length - 1)) / stacks.length)
        .clamp(1.0, 24.0);
    final whole = width * stacks.length + gap * (stacks.length - 1);
    for (final (i, group) in bars.indexed) {
      for (final (s, stack) in group.indexed) {
        final at = x(i) - whole / 2 + s * (width + gap);
        for (final (k, (from, to, color)) in stack.indexed) {
          if (from == to) continue;
          final end = y(to);
          var base = y(from);
          if (from != 0 && (end - base).abs() > 3) {
            base += end < base ? -1.5 : 1.5;
          }
          final outer = !stack.skip(k + 1).any((part) => part.$1 != part.$2);
          final round = Radius.circular(
            outer ? math.min(4, math.min(width / 2, (end - base).abs())) : 0,
          );
          final up = end < base;
          canvas.drawRRect(
            RRect.fromRectAndCorners(
              Rect.fromLTRB(
                at,
                math.min(base, end),
                at + width,
                math.max(base, end),
              ),
              topLeft: up ? round : Radius.zero,
              topRight: up ? round : Radius.zero,
              bottomLeft: up ? Radius.zero : round,
              bottomRight: up ? Radius.zero : round,
            ),
            Paint()..color = i == active ? color : color.withValues(alpha: .55),
          );
        }
      }
    }
  }

  @override
  bool shouldRepaint(_ChartPainter old) =>
      old.points != points || old.active != active || old.scaler != scaler;
}

/// Named amounts as bars from one zero line. Below zero runs to the left.
class AmountBars extends StatelessWidget {
  const AmountBars({
    super.key,
    required this.rows,
    required this.format,
    this.color = ChartInk.sales,
  });

  final List<(String, Decimal)> rows;
  final AmountFormat format;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final values = [for (final (_, amount) in rows) amount.toDouble()];
    final low = values.fold(0.0, math.min), high = values.fold(0.0, math.max);
    final span = high == low ? 1.0 : high - low;
    return Column(
      spacing: 10,
      children: [
        for (final (i, (label, amount)) in rows.indexed)
          Column(
            spacing: 4,
            children: [
              Row(
                spacing: 8,
                children: [
                  Expanded(
                    child: Text(
                      label,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 13),
                    ),
                  ),
                  _Figure(format(amount)),
                ],
              ),
              LayoutBuilder(
                builder: (_, box) {
                  final scale = box.maxWidth / span, n = values[i];
                  return Container(
                    height: 9,
                    alignment: Alignment.centerLeft,
                    padding: EdgeInsets.only(
                      left: (math.min(n, 0.0) - low) * scale,
                    ),
                    decoration: BoxDecoration(
                      color: BrandColors.canvas,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    child: Container(
                      width: n.abs() * scale,
                      decoration: BoxDecoration(
                        color: n < 0 ? ChartInk.negative : color,
                        borderRadius: BorderRadius.horizontal(
                          left: Radius.circular(n < 0 ? 4 : 0),
                          right: Radius.circular(n < 0 ? 0 : 4),
                        ),
                      ),
                    ),
                  );
                },
              ),
            ],
          ),
      ],
    );
  }
}

/// Shares of one whole. Only for a few parts that cannot be negative.
class DonutChart extends StatelessWidget {
  const DonutChart({
    super.key,
    required this.slices,
    required this.format,
    required this.empty,
  });

  final List<(ChartMark, Decimal)> slices;
  final AmountFormat format;
  final String empty;

  @override
  Widget build(BuildContext context) {
    final total = slices.fold(Decimal.zero, (sum, s) => sum + s.$2);
    if (total <= Decimal.zero || slices.any((s) => s.$2 < Decimal.zero)) {
      return ChartEmpty(empty);
    }
    final shares = [
      for (final (_, amount) in slices) amount.toDouble() / total.toDouble(),
    ];
    return Column(
      children: [
        SizedBox(
          width: 176,
          height: 176,
          child: CustomPaint(
            painter: _DonutPainter(shares, [
              for (final (mark, _) in slices) mark.color,
            ]),
            child: Padding(
              padding: const EdgeInsets.all(30),
              child: Center(
                child: FittedBox(
                  child: Column(
                    children: [
                      const Text(
                        'Total costs',
                        style: TextStyle(
                          fontSize: 12,
                          color: BrandColors.muted,
                        ),
                      ),
                      Text(
                        format(total),
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: 8),
        for (final (i, (mark, amount)) in slices.indexed)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Row(
              children: [
                _Key(mark.color),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(mark.label, style: const TextStyle(fontSize: 13)),
                ),
                _Figure(
                  '${format(amount)}  ·  ${(shares[i] * 100).toStringAsFixed(1)}%',
                ),
              ],
            ),
          ),
      ],
    );
  }
}

class _DonutPainter extends CustomPainter {
  _DonutPainter(this.shares, this.colors);

  final List<double> shares;
  final List<Color> colors;

  @override
  void paint(Canvas canvas, Size size) {
    final ring = (Offset.zero & size).deflate(12);
    var start = -math.pi / 2;
    for (final (i, share) in shares.indexed) {
      final sweep = share * 2 * math.pi;
      if (share > 0) {
        canvas.drawArc(
          ring,
          start,
          math.max(.01, sweep - (share < 1 ? .025 : 0)),
          false,
          Paint()
            ..color = colors[i]
            ..style = PaintingStyle.stroke
            ..strokeWidth = 22,
        );
      }
      start += sweep;
    }
  }

  @override
  bool shouldRepaint(_DonutPainter old) => old.shares != shares;
}
