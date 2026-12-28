import 'dart:ui';

import 'package:flutter/painting.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

import '../auth/auth_controller.dart';
import '../transactions/settlement.dart';
import 'share_file.dart';

/// Whose details a document carries.
enum Letterhead {
  /// Issued: it keeps the details it was issued with.
  issued,

  /// A draft, statement or report, which carries today's.
  current,
}

/// A business document or report to print or send, holding only what the server
/// returned for the saved record. Every figure arrives already formatted:
/// nothing is worked out here.
class PrintableDocument {
  const PrintableDocument({
    required this.title,
    required this.fileName,
    this.letterhead = Letterhead.current,
    this.issuedAs,
    this.summary = const [],
    this.headers = const [],
    this.rows = const [],
    this.textColumns = 1,
    this.totals = const [],
    this.notes = const [],
  });

  final String title;
  final String fileName;
  final Letterhead letterhead;

  /// Null on an issued document means the details were never kept.
  final IssuedAs? issuedAs;
  final List<(String, String)> summary;
  final List<String> headers;
  final List<List<String>> rows;

  /// How many leading columns hold words. The rest are figures.
  final int textColumns;
  final List<(String, String)> totals;
  final List<String> notes;
}

/// What the font carried for documents can draw.
final _plain = RegExp(
  '^[\u0000-\u024f\u0370-\u052f\u1e00-\u1fff\u2010-\u2027\u2030-\u205e'
  '\u20a0-\u20bf\u2122]*\$',
);
final _rightToLeft = RegExp('[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]');

/// Text drawn by the phone, at [_drawnSize] points to an em.
class _Drawn {
  const _Drawn(this.image, this.size);

  final pw.MemoryImage image;
  final Size size;
}

const _drawnSize = 10.0;

/// Draws [text] with the phone's own fonts and text engine. PDF text of this
/// kind comes out with the letters of Urdu and Arabic unjoined, or as boxes.
Future<_Drawn> _draw(String text) async {
  const scale = 5.0;
  final painter = TextPainter(
    text: TextSpan(
      text: text,
      style: const TextStyle(
        fontSize: _drawnSize,
        color: Color(0xff000000),
        fontFamilyFallback: ['Noto Naskh Arabic', 'Noto Sans Arabic'],
      ),
    ),
    textDirection: text.startsWith(_rightToLeft)
        ? TextDirection.rtl
        : TextDirection.ltr,
  )..layout(maxWidth: 500);
  final recorder = PictureRecorder();
  final canvas = Canvas(recorder)..scale(scale);
  painter.paint(canvas, Offset.zero);
  final size = painter.size;
  final picture = recorder.endRecording();
  final image = await picture.toImage(
    (size.width * scale).ceil().clamp(1, 4000),
    (size.height * scale).ceil().clamp(1, 8000),
  );
  final png = await image.toByteData(format: ImageByteFormat.png);
  image.dispose();
  picture.dispose();
  painter.dispose();
  return _Drawn(pw.MemoryImage(png!.buffer.asUint8List()), size);
}

/// Draws [document] as a PDF, on this phone.
Future<Uint8List> renderDocument(
  PrintableDocument document, {
  required IssuedAs brand,
}) async {
  Future<pw.Font> font(String name) async =>
      pw.Font.ttf(await rootBundle.load('assets/fonts/$name.ttf'));
  final emblem = pw.MemoryImage(
    (await rootBundle.load('assets/brand/emblem.png')).buffer.asUint8List(),
  );
  final pdf = pw.Document(
    title: document.title,
    theme: pw.ThemeData.withFont(
      base: await font('NotoSans-Regular'),
      bold: await font('NotoSans-Bold'),
    ),
  );
  const muted = PdfColor.fromInt(0xff5b6660);
  const line = PdfColor.fromInt(0xffd5ddd8);
  final small = const pw.TextStyle(fontSize: 9, color: muted);
  final strong = pw.TextStyle(fontWeight: pw.FontWeight.bold);
  final business = brand.business.split('\n');
  final party = document.issuedAs?.party ?? '';

  final drawn = <String, _Drawn>{};
  for (final text in {
    document.title,
    business.first,
    business.skip(1).join(' · '),
    ...party.split('\n'),
    for (final (label, value) in [...document.summary, ...document.totals]) ...[
      label,
      value,
    ],
    for (final row in document.rows) ...row,
    ...document.notes,
    brand.footer,
  }) {
    if (!_plain.hasMatch(text)) drawn[text] = await _draw(text);
  }

  pw.Widget write(String text, {pw.TextStyle? style, pw.TextAlign? align}) {
    final picture = drawn[text];
    if (picture == null) return pw.Text(text, style: style, textAlign: align);
    final scale = (style?.fontSize ?? 10) / _drawnSize;
    return pw.Align(
      alignment: align == pw.TextAlign.right
          ? pw.Alignment.centerRight
          : pw.Alignment.centerLeft,
      heightFactor: 1,
      child: pw.Image(
        picture.image,
        width: picture.size.width * scale,
        height: picture.size.height * scale,
      ),
    );
  }

  pw.Widget pairs(List<(String, String)> rows) => pw.Column(
    children: [
      for (final (label, value) in rows)
        pw.Padding(
          padding: const pw.EdgeInsets.symmetric(vertical: 2),
          child: pw.Row(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Expanded(child: write(label, style: small)),
              pw.SizedBox(width: 12),
              pw.Expanded(
                child: write(
                  value,
                  style: const pw.TextStyle(fontSize: 10),
                  align: pw.TextAlign.right,
                ),
              ),
            ],
          ),
        ),
    ],
  );

  pdf.addPage(
    pw.MultiPage(
      pageFormat: PdfPageFormat.a4,
      margin: const pw.EdgeInsets.all(36),
      // The default stops at twenty, which a long statement passes.
      maxPages: 2000,
      footer: (context) => pw.Row(
        mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
        children: [
          pw.Expanded(child: write(document.title, style: small)),
          pw.Text(
            'Page ${context.pageNumber} of ${context.pagesCount}',
            style: small,
          ),
        ],
      ),
      build: (context) => [
        pw.Row(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.Image(emblem, width: 44, height: 44),
            pw.SizedBox(width: 12),
            pw.Expanded(
              child: pw.Column(
                crossAxisAlignment: pw.CrossAxisAlignment.start,
                children: [
                  write(business.first, style: strong.copyWith(fontSize: 16)),
                  write(document.title, style: strong),
                  if (business.length > 1)
                    write(business.skip(1).join(' · '), style: small),
                ],
              ),
            ),
          ],
        ),
        pw.Divider(color: line),
        if (party.isNotEmpty)
          pw.Padding(
            padding: const pw.EdgeInsets.only(bottom: 6),
            child: pw.Column(
              crossAxisAlignment: pw.CrossAxisAlignment.start,
              children: [for (final part in party.split('\n')) write(part)],
            ),
          ),
        pairs(document.summary),
        if (document.headers.isNotEmpty) ...[
          pw.SizedBox(height: 10),
          pw.TableHelper.fromTextArray(
            headers: document.headers,
            data: [
              for (final row in document.rows)
                [
                  for (final (index, cell) in row.indexed)
                    write(
                      cell,
                      style: const pw.TextStyle(fontSize: 9),
                      align: index < document.textColumns
                          ? null
                          : pw.TextAlign.right,
                    ),
                ],
            ],
            headerStyle: strong.copyWith(fontSize: 9),
            headerDecoration: const pw.BoxDecoration(
              color: PdfColor.fromInt(0xffe9f8ef),
            ),
            border: const pw.TableBorder(
              horizontalInside: pw.BorderSide(color: line, width: 0.5),
              bottom: pw.BorderSide(color: line, width: 0.5),
            ),
            cellPadding: const pw.EdgeInsets.all(5),
            headerAlignments: {
              for (var i = 0; i < document.headers.length; i++)
                i: i < document.textColumns
                    ? pw.Alignment.centerLeft
                    : pw.Alignment.centerRight,
            },
            cellAlignments: {
              for (var i = 0; i < document.headers.length; i++)
                i: i < document.textColumns
                    ? pw.Alignment.centerLeft
                    : pw.Alignment.centerRight,
            },
          ),
        ],
        if (document.totals.isNotEmpty) ...[
          pw.SizedBox(height: 10),
          pairs(document.totals),
        ],
        for (final note in document.notes)
          pw.Padding(
            padding: const pw.EdgeInsets.only(top: 8),
            child: write(note),
          ),
        if (brand.footer.isNotEmpty)
          pw.Padding(
            padding: const pw.EdgeInsets.only(top: 14),
            child: write(brand.footer, style: small),
          ),
        if (document.letterhead == Letterhead.issued &&
            document.issuedAs == null)
          pw.Padding(
            padding: const pw.EdgeInsets.only(top: 8),
            child: write(
              'Business details shown are current. Those at the time of issue '
              'were not recorded.',
              style: small,
            ),
          ),
      ],
    ),
  );
  return pdf.save();
}

/// Makes the PDF of [document], reading today's business details only when it
/// was not issued with its own.
Future<SharedFile> documentFile(
  WidgetRef ref,
  PrintableDocument document,
) async {
  final brand =
      document.issuedAs ??
      IssuedAs.fromSettings(
        await ref.read(accountClientProvider).client.record('/erp/settings'),
      );
  return SharedFile(
    '${document.fileName}.pdf',
    'application/pdf',
    await renderDocument(document, brand: brand),
  );
}
