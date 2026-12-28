# Bismillah Plastics CRM — Android client

The Flutter client for the [Bismillah Plastics CRM](../../README.md). It talks to
the same NestJS API as the web workspace, over the same frozen `openapi-v1.json`
contract, and covers every module: masters, registers, all
transaction kinds, payment allocation, returns and refunds, sales invoicing and receipts, inventory, ledgers, reports, settings and
administration.

Application id `com.bismillahplastics.crm`. Android is the only target that is
built and tested; the iOS folder is the unmodified Flutter scaffold.

## Requirements

Flutter with Dart `^3.13.7`, and an Android device or emulator on Android 7.0 (API 24) or later
(`flutter_secure_storage` v11 wraps the session token in the Android Keystore).

## Running against a local API

The base URL is injected at build time and is never hardcoded, so every run
needs `--dart-define`. The API itself must already be running
(`npm run dev:api` at the repository root). It uses the database named in
`apps/api/.env`: check that this is a local one first.

**Emulator** — `10.0.2.2` is the emulator's alias for the host machine:

```bash
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:4000/api/v1
```

**Physical device over USB** — `10.0.2.2` does not exist on a real phone. Map
the host port onto the device instead, then use loopback:

```bash
adb reverse tcp:4000 tcp:4000
flutter run --dart-define=API_BASE_URL=http://127.0.0.1:4000/api/v1
```

`adb reverse` has to be re-run whenever the device reconnects. Cleartext HTTP is
permitted in debug builds only, via `android/app/src/debug/res/xml/network_security_config.xml`.

## Checks

```bash
flutter analyze
flutter test
```

Six tests in `live_server_test.dart` are skipped here. They need a server, and
run with `npm run test:db:isolated -w @bp/api -- mobile-client acceptance request-safety` from the root.

`layout_test.dart` opens every screen on small phones and with large text, using
replies recorded from the real API in `test/support/month.json`. When replies change shape,
record them again: `BP_RECORD=1 npm run test:db:isolated -w @bp/api -- acceptance`.

`integration_test/device_test.dart` works through a day on a real Android system.
It types a fictional password and posts entries, so it runs only against the
throwaway server of `apps/api/test/device-database.test.mjs`. Build it first,
then name the device:

```bash
flutter build apk --debug -P deviceTest=true --target integration_test/device_test.dart --dart-define=API_BASE_URL=http://127.0.0.1:4010/api/v1
BP_DEVICE=emulator-5554 npm run test:db:isolated -w @bp/api -- device
```

`deviceTest` gives it an application id of its own, so the CRM app on the device and
its data are left alone; the test removes itself at the end. The file replaces the
ordinary debug APK: build the app again afterwards.

Once the API holds allocations, returns, refunds or the new openings, it refuses
apps older than 1.2.0. See `docs/operations.md`.

`test/query_contract_test.dart` reads the real `openapi-v1.json` from the
repository root and fails if this client would send a query parameter the API
rejects. It is the reason the register and master lists stopped breaking with
`VALIDATION_ERROR`, so keep it passing rather than updating it to match new code.

## How it is put together

`lib/src` follows the backend's own unification rather than inventing a parallel
structure: all transaction kinds share one module, three registers share one,
and three master kinds share one.

| Folder | Contents |
| --- | --- |
| `api` | Dio client, envelope parsing, typed `ApiException` |
| `auth` | Login, mandatory TOTP, recovery codes, token storage, silent renewal |
| `common` | Theme, money and business-date helpers, paged lists, pickers, the unsaved-changes guard |
| `config` | Build-time `ApiConfig`, including timeouts matched to server limits |
| `masters` `registers` `transactions` `sales` | The business modules |
| `dashboard` `reports` `settings` `administration` | Overview, analytics and admin |

Three rules carried over from the API, worth preserving:

- **Money is `Decimal`, never `double`.** `Money.format` mirrors the web's
  `formatPkr` digit for digit so the two clients never disagree on a figure.
- **Write timeouts are 60s.** Posting waits on a global advisory lock; timing out
  earlier would abandon a request that still commits.
- **Every posting goes through `api/submission.dart`.** It stores the key and body
  before sending and keeps them until the server's answer is known, so a retry
  cannot post twice. Only a definite refusal gets a fresh key.

## Release builds

Two things differ from a debug run.

**The branding is platform resources, not Flutter assets.** The launcher icon,
adaptive icon and splash live in `android/app/src/main/res`, generated from
`assets/brand/emblem.png`. Android never reads Flutter assets for these, so
changing the emblem alone does not change the icon — the `res/` files have to be
regenerated, trimming on a visible-alpha threshold because the source PNG
carries a faint halo out to its edge that would otherwise be centred instead of
the logo.

**Cleartext is blocked.** The release manifest has no network security config,
so the app can only reach an API over HTTPS. Point it at a deployed origin:

```bash
flutter build apk --release --dart-define=API_BASE_URL=https://your-app.vercel.app/api/v1
```

Use `flutter build appbundle` instead if you are uploading to Google Play.

**Release builds must be signed with your own key.** The Flutter template signed
them with the debug key; that is replaced with a real `signingConfigs` block
reading `android/key.properties`, which is never committed.

Generate the keystore yourself so the password never passes through anything
else. On Windows, `keytool` ships with Android Studio's JDK:

```powershell
& "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" `
  -genkeypair -v -keystore "$env:USERPROFILE\bp-crm-upload.jks" `
  -storetype PKCS12 -keyalg RSA -keysize 2048 -validity 10000 -alias upload
```

It prompts for a password and your details. Then copy
`android/key.properties.example` to `android/key.properties` and fill in the
four values:

```properties
storePassword=<the password you just chose>
keyPassword=<the same password, unless you set a separate key password>
keyAlias=upload
storeFile=C:/Users/<you>/bp-crm-upload.jks
```

Keep the keystore outside the repository. `key.properties`, `*.jks` and
`*.keystore` are all ignored, but the safest place for the file is somewhere the
project cannot reach at all.

**Back the keystore up.** Losing it means you can never publish an update to
`com.bismillahplastics.crm` again — on Play the application id is permanently
bound to the signing key, and sideloaded users would have to uninstall and
reinstall, losing nothing here but a known-good upgrade path.

Without `key.properties`, a release build **fails** with an explanation rather
than producing an artifact. That is deliberate: the Flutter default falls back to
the debug key, whose private key ships with every Android SDK, so anyone could
forge an update — and an unsigned APK is still named `app-release.apk`, is a
plausible size, and just silently refuses to install.

## Distribution

The Play Store is not required. For a small, known set of users:

| Route | Cost | Gets you |
| --- | --- | --- |
| Direct APK | free | Send the file; the user allows installs from unknown sources. No auto-updates. |
| Firebase App Distribution | free | Testers get an install link, and you push new builds from the CLI. |
| Play internal testing | $25 once | Up to 100 testers install through Play normally, with auto-updates and no warnings. |

## Known gaps

- No offline mode; connectivity is required.
- No push notifications. Screens fetch on load and on pull-to-refresh, so data
  is fresh rather than live.
- A sleeping free-tier API takes longer to wake than the 10s connect timeout
  here, so the first request after an idle spell reads as a connection failure.
- Files are PDF or CSV. Excel files and the dashboard's trend chart are web only.
