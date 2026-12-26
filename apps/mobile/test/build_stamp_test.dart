import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/src/common/build_info.dart';
import 'package:package_info_plus/package_info_plus.dart';

/// Settings shows the installed build so a bug report can name it.
///
/// Order matters here and cannot be avoided: PackageInfo caches the first
/// result it ever produces in a private static, with no public reset, so once
/// a mock is installed every later call returns it. The unavailable case has
/// to run before any mock exists.
void main() {
  test('returns null when the platform cannot supply package info', () async {
    // No mock registered and no plugin behind the channel, which is what a
    // failed platform call looks like.
    expect(await installedBuildLabel(), isNull);
  });

  test('reports the version and the build number together', () async {
    PackageInfo.setMockInitialValues(
      appName: 'Bismillah Plastics CRM',
      packageName: 'com.bismillahplastics.crm',
      version: '1.1.0',
      buildNumber: '2',
      buildSignature: '',
    );

    // The build number is the part that separates two APKs both calling
    // themselves 1.1.0, so showing the version alone would not settle which
    // build someone is running.
    expect(await installedBuildLabel(), 'Version 1.1.0 (build 2)');
  });
}
