import 'package:package_info_plus/package_info_plus.dart';

/// The installed build, as "Version 1.1.0 (build 2)", or null if unavailable.
///
/// Read from the platform's own package metadata rather than a compile-time
/// constant, so it is the version of the APK actually running and cannot drift
/// from the file someone installed the way a value passed at build time could.
///
/// The build number matters as much as the version: it is what distinguishes
/// two APKs that both call themselves 1.1.0, which is exactly the confusion
/// this exists to settle when someone reports a bug.
///
/// Returns null rather than throwing. A settings screen that cannot name its
/// own build is a small loss; one that shows an error instead of the settings
/// is a larger one.
Future<String?> installedBuildLabel() async {
  try {
    final info = await PackageInfo.fromPlatform();
    return 'Version ${info.version} (build ${info.buildNumber})';
  } catch (_) {
    return null;
  }
}
