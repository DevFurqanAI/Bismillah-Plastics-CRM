import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

import '../api/api_client.dart';
import '../api/api_exception.dart';
import 'widgets/async_view.dart';

/// A file made on this phone from records the CRM returned.
class SharedFile {
  const SharedFile(this.name, this.mime, this.bytes);

  final String name;
  final String mime;
  final Uint8List bytes;
}

typedef FileSharer = Future<void> Function(SharedFile file, Rect? origin);

/// Hands a file to the phone's own share sheet, where it can be sent, saved or
/// printed. Nothing is uploaded by this app.
final fileSharerProvider = Provider<FileSharer>(
  (ref) => (file, origin) async {
    await SharePlus.instance.share(
      ShareParams(
        files: [XFile.fromData(file.bytes, mimeType: file.mime)],
        // The name given to XFile.fromData is ignored on phones.
        fileNameOverrides: [file.name],
        sharePositionOrigin: origin,
      ),
    );
  },
);

/// The same file the web exports: exact figures as text, a byte order mark so
/// spreadsheets read names correctly, and nothing that could run as a formula.
SharedFile csvFile(
  String name,
  List<String> headers,
  Iterable<List<Object?>> rows,
) {
  String cell(Object? value) {
    var text = '${value ?? ''}';
    if (value is String &&
        RegExp(r'^\s*[=+\-@\t\r\n]').hasMatch(text) &&
        !RegExp(r'^-?\d+(?:\.\d+)?$').hasMatch(text)) {
      text = "'$text";
    }
    return '"${text.replaceAll('"', '""')}"';
  }

  final data = [
    headers,
    ...rows,
  ].map((row) => row.map(cell).join(',')).join('\r\n');
  return SharedFile(
    '$name.csv',
    'text/csv',
    Uint8List.fromList(utf8.encode('\ufeff$data')),
  );
}

/// Reads every page of a list for a file, starting again if an entry was made
/// meanwhile: pages read before and after it would not add up to one list.
/// Follows `wholeList` in apps/web/src/app/whole-list.ts.
Future<List<Map<String, dynamic>>> wholeList(
  ApiClient client,
  String path,
  Map<String, dynamic> query,
) async {
  Future<Map<String, dynamic>> load(int page) =>
      client.get(path, query: {...query, 'page': '$page', 'pageSize': '100'});
  List<Object?> data(Map<String, dynamic> page) =>
      page['data'] as List? ?? const [];
  int meta(Map<String, dynamic> page, String key) =>
      (page['meta'] as Map?)?[key] as int? ?? 0;

  for (var attempt = 0; attempt < 4; attempt++) {
    final pages = [await load(1)];
    final total = meta(pages.first, 'total');
    var steady = true;
    while (steady && pages.length < meta(pages.first, 'totalPages')) {
      final next = await load(pages.length + 1);
      pages.add(next);
      steady = meta(next, 'total') == total;
    }
    // A changed figure can leave the count alone, so read again and compare:
    // all of a short list, the first page of a long one.
    final again = pages.length == 1
        ? 0
        : pages.length <= 10
        ? pages.length
        : 1;
    for (var p = 0; steady && p < again; p++) {
      steady = jsonEncode(await load(p + 1)) == jsonEncode(pages[p]);
    }
    final rows = [
      for (final page in pages)
        for (final row in data(page)) (row as Map).cast<String, dynamic>(),
    ];
    if (steady && rows.length == total) return rows;
  }
  throw ApiException.local(
    'Entries are being made while this file is prepared. Try again in a '
    'moment.',
  );
}

/// Offers one or more files made from what is on screen.
class ShareButton extends ConsumerStatefulWidget {
  const ShareButton({super.key, required this.files});

  /// What each file is called in the menu, and how to make it.
  final Map<String, Future<SharedFile> Function()> files;

  @override
  ConsumerState<ShareButton> createState() => _ShareButtonState();
}

class _ShareButtonState extends ConsumerState<ShareButton> {
  bool _busy = false;

  Future<void> _share(Future<SharedFile> Function() make) async {
    final box = context.findRenderObject() as RenderBox?;
    final origin = box == null || !box.hasSize
        ? null
        : box.localToGlobal(Offset.zero) & box.size;
    setState(() => _busy = true);
    try {
      final file = await make();
      if (!mounted) return;
      await ref.read(fileSharerProvider)(file, origin);
    } on ApiException catch (failure) {
      if (mounted) showApiError(context, failure);
    } on Object {
      // The record itself is safe on the server, whatever went wrong here.
      if (mounted) {
        showApiError(
          context,
          ApiException.local('The file could not be shared. Try again.'),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_busy) {
      return const Padding(
        padding: EdgeInsets.all(14),
        child: SizedBox(
          width: 20,
          height: 20,
          child: CircularProgressIndicator(
            strokeWidth: 2,
            semanticsLabel: 'Preparing file',
          ),
        ),
      );
    }
    if (widget.files.length == 1) {
      final MapEntry(:key, :value) = widget.files.entries.single;
      return IconButton(
        icon: const Icon(Icons.share_outlined),
        tooltip: key,
        onPressed: () => _share(value),
      );
    }
    return PopupMenuButton<String>(
      icon: const Icon(Icons.share_outlined),
      tooltip: 'Share',
      onSelected: (name) => _share(widget.files[name]!),
      itemBuilder: (_) => [
        for (final name in widget.files.keys)
          PopupMenuItem(value: name, child: Text(name)),
      ],
    );
  }
}
