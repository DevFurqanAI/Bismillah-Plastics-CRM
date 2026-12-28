import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Release signing material, deliberately outside the repository.
// Create android/key.properties from key.properties.example; see the README.
val keystorePropertiesFile = rootProject.file("key.properties")
val hasReleaseKey = keystorePropertiesFile.exists()
val keystoreProperties = Properties().apply {
    if (hasReleaseKey) FileInputStream(keystorePropertiesFile).use { load(it) }
}
if (!hasReleaseKey) {
    // Fail the build rather than emit an unsigned artifact. Without this the
    // output is still called app-release.apk, is a plausible 45 MB, and simply
    // will not install, with nothing anywhere explaining why. Flutter filters
    // Gradle warnings out of its own output, so a warning is not enough.
    gradle.taskGraph.whenReady {
        val releasing = allTasks.any { task ->
            task.name.startsWith("assemble") || task.name.startsWith("bundle") ||
                task.name.startsWith("package") || task.name.startsWith("install")
        } && allTasks.any { it.name.contains("Release") }
        if (releasing) {
            throw GradleException(
                "Release signing is not configured: android/key.properties is missing. " +
                "Copy android/key.properties.example, generate a keystore with keytool, " +
                "and see apps/mobile/README.md. Refusing to produce an unsigned release."
            )
        }
    }
}

android {
    namespace = "com.bismillahplastics.crm"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.bismillahplastics.crm"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = keystoreProperties.getProperty("storeFile")?.let { file(it) }
                storePassword = keystoreProperties.getProperty("storePassword")
            }
        }
    }

    buildTypes {
        debug {
            // The device test clears its app's data, so it gets an app of its
            // own beside the real one. See integration_test/device_test.dart.
            if (project.hasProperty("deviceTest")) applicationIdSuffix = ".devicetest"
        }
        release {
            // No key, no signature: the release build is left unsigned rather
            // than falling back to the debug key, which the Flutter template
            // does. A debug-signed APK installs perfectly well when sideloaded,
            // and the debug key ships with every Android SDK, so anyone could
            // forge an update for it. Unsigned fails closed instead — the APK
            // simply will not install — which is the safer of the two.
            signingConfig = if (hasReleaseKey) signingConfigs.getByName("release") else null
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
