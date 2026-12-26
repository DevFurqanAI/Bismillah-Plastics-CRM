# Mobile API integration guide (Flutter / Android Studio)

This guide is for building the Bismillah Plastics CRM mobile app against the **same** NestJS
server the React web app uses. There is one backend, one database, and one API contract
(`/api/v1`). Nothing in this guide requires a mobile-only server.

The machine-readable contract is [`openapi-v1.json`](../openapi-v1.json) at the repository root.
It is generated from the running implementation — regenerate it with `npm run openapi:export`.
A contract test fails the build if the committed file drifts from the code.

Every request and response shown below was **captured from a live local server** on 2026-12-26
against the dedicated test database, not written by hand.

---

## 1. Base URL and connectivity

The development server binds to **loopback only** (`127.0.0.1:4000`) and serves everything under
the `/api/v1` prefix. Loopback binding is deliberate: the factory's business data is never exposed
to the local network during development.

| Target | Base URL | Setup required |
| --- | --- | --- |
| Android emulator | `http://10.0.2.2:4000/api/v1` | None. `10.0.2.2` is the emulator's alias for the host machine's loopback. |
| Physical Android device (USB) | `http://127.0.0.1:4000/api/v1` | `adb reverse tcp:4000 tcp:4000` |
| Desktop/web debug target | `http://127.0.0.1:4000/api/v1` | None. |

**Prefer `adb reverse` for physical devices.** It tunnels the device's own `localhost:4000` to the
host's loopback over USB, so the server stays loopback-bound and no business data is published to
the Wi-Fi network. Re-run the command after every reconnect:

```powershell
adb reverse tcp:4000 tcp:4000
adb reverse --list
```

Only if USB tunnelling is impossible should you bind the server to the LAN, and that is a
deliberate, temporary change — not the default.

### Configure the base URL per build, never hardcoded

```dart
// lib/config/api_config.dart
class ApiConfig {
  // Supplied at build time: flutter run --dart-define=API_BASE_URL=http://10.0.2.2:4000/api/v1
  static const baseUrl = String.fromEnvironment('API_BASE_URL');

  static void assertConfigured() {
    if (baseUrl.isEmpty) {
      throw StateError('API_BASE_URL is not set. Pass it with --dart-define.');
    }
  }
}
```

Launch configurations in Android Studio (`Run → Edit Configurations → Additional run args`):

```
--dart-define=API_BASE_URL=http://10.0.2.2:4000/api/v1
```

Never commit a production URL, credential, or MFA secret into the Dart source or
`AndroidManifest.xml`.

### Cleartext HTTP in debug builds only

Android 9+ blocks cleartext HTTP. The development server is plain HTTP on loopback, so the debug
build needs a narrowly scoped exception. Put it in the **debug** source set so it can never reach a
release build:

`android/app/src/debug/res/xml/network_security_config.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <!-- Debug only. Release builds must use HTTPS with no cleartext permitted. -->
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">10.0.2.2</domain>
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">localhost</domain>
  </domain-config>
</network-security-config>
```

`android/app/src/debug/AndroidManifest.xml`

```xml
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:networkSecurityConfig="@xml/network_security_config" />
</manifest>
```

Do **not** set `android:usesCleartextTraffic="true"` in the main manifest — that would weaken the
release build too.

---

## 2. Request conventions

Every request from the mobile app must send:

| Header | Value | Why |
| --- | --- | --- |
| `X-BP-Client` | `native` | Identifies the client as native on **every** request, including login. |
| `Authorization` | `Bearer <token>` | On every request once a session exists. |
| `Content-Type` | `application/json` | On requests with a body. |

`X-BP-Client: native` is mandatory on writes. The server applies a browser CSRF check
(`Origin` + `X-BP-Request`) to every unsafe method, and skips it only when this header is present.
A bearer token alone is **not** enough — a `POST` carrying a valid token but no `X-BP-Client`
header returns `403 FORBIDDEN`. There is a test that locks this behaviour in place.

Native clients do not send `Origin` and are not subject to CORS; CORS is a browser mechanism.
Web CSRF protection is unchanged and was not weakened to accommodate mobile.

```dart
final dio = Dio(BaseOptions(
  baseUrl: ApiConfig.baseUrl,
  headers: {'X-BP-Client': 'native'},
  // Writes serialise behind a single database advisory lock and the posting transaction
  // allows up to 20s, plus up to 10s waiting for the lock. Do not time out before the
  // server does, or you will abandon a request that is still going to commit.
  connectTimeout: const Duration(seconds: 10),
  sendTimeout: const Duration(seconds: 60),
  receiveTimeout: const Duration(seconds: 60),
  // Handle every status code yourself rather than letting Dio throw; the retry
  // helper below inspects the status directly.
  validateStatus: (status) => status != null,
));
```

---

## 3. Authentication and MFA

MFA is **mandatory** for every account, mobile included. Authentication is two steps: password,
then a TOTP code. No session exists until the second step succeeds.

### 3.1 Sign in

**Step 1 — password.** `POST /auth/login`

```json
{ "email": "owner@example.invalid", "password": "«the account password»" }
```

Response when the account already has an authenticator (`kind: "verify"`), or on an account's very
first sign-in (`kind: "enroll"`, which additionally returns a one-time `setupKey`):

```json
{
  "kind": "enroll",
  "challenge": "QbNHNyLdrVXSSO3csRXzrvBb1MwPoqx4uV5iRtaNV4I",
  "expiresAt": "2026-12-26T09:57:08.093Z",
  "setupKey": "U3FUZMECA45XL7ANKVCKK7E26IVPVB7Q"
}
```

The challenge expires in **5 minutes**. It is not a session and grants no access.

**Step 2 — TOTP.** `POST /auth/mfa/verify`

```json
{ "challenge": "QbNHNyLdrVXSSO3csRXzrvBb1MwPoqx4uV5iRtaNV4I", "code": "025925" }
```

Response — note `token`, which web clients never receive (they get an `HttpOnly` cookie instead):

```json
{
  "data": {
    "id": "826d2283-c56e-4343-827f-b9c91e829169",
    "email": "owner@example.invalid",
    "displayName": "Owner",
    "role": "SUPER_ADMIN",
    "isActive": true
  },
  "expiresAt": "2027-01-25T09:52:08.154Z",
  "token": "1tkYjuGbW45XKli-KZnnOAGEFma6vITx1BHiRWhCdfQ"
}
```

Store `token` in secure storage immediately (section 4) and send it as
`Authorization: Bearer <token>` from then on.

### 3.2 Enrollment (`kind: "enroll"`)

`setupKey` is a 32-character base32 TOTP secret, returned **once**. Show it to the user so they can
add it to Google Authenticator or similar, then complete step 2 with a code from that authenticator.

TOTP parameters: **SHA-1, 6 digits, 30-second period** (standard authenticator defaults). Build the
`otpauth://` URI client-side — there is no QR endpoint on the server:

```dart
String otpauthUri(String email, String setupKey) =>
    'otpauth://totp/${Uri.encodeComponent('Bismillah Plastics:$email')}'
    '?secret=$setupKey&issuer=${Uri.encodeComponent('Bismillah Plastics')}'
    '&algorithm=SHA1&digits=6&period=30';
```

Never log or persist `setupKey` after enrollment completes.

### 3.3 Recovery codes

Ten single-use codes, each formatted `xxxxxxxx-xxxxxxxx-xxxxxxxx-xxxxxxxx` (hex).

- `POST /auth/mfa/recover` with `{ challenge, code }` consumes one code and returns a **new enroll
  challenge** with a fresh `setupKey`, so the user can register a replacement authenticator. All
  existing sessions are revoked.
- `GET /auth/recovery` returns how many unused codes remain.
- `POST /auth/recovery/generate` replaces the whole set; it requires the current password **and** a
  fresh TOTP code, revokes every other session, and rotates the caller's own token. For a native
  session the new `token` comes back in the response body — persist it, replacing the old one.

### 3.4 A real gotcha: one TOTP step is never reused

The server records the last accepted TOTP step and refuses any step less than or equal to it. If a
user signs out and straight back in within the same 30-second window, the second code is rejected
even though the authenticator shows it. Surface this as "wait for the next code" rather than
"wrong code".

### 3.5 Rate limits

Login is throttled per account and globally: 5 attempts per email per minute, 20 across all
accounts per minute, and 2 concurrent logins. Exceeding any of these returns `429 RATE_LIMITED`.
A single MFA challenge allows 5 code attempts before it is dead and the user must sign in again.

---

## 4. Session lifecycle and secure storage

| Property | Native session | Web session |
| --- | --- | --- |
| Transport | `Authorization: Bearer <token>` | `HttpOnly` cookie |
| Lifetime | **30 days** | 8 hours |
| Renewable | Yes, `POST /auth/session/renew` | No |

The token is an opaque 43-character random string. The server stores only a SHA-256 hash of it, so
a leaked database does not yield usable tokens — but a leaked token is a live credential until it
expires or is revoked.

**Storage requirements.** Persist the token with
[`flutter_secure_storage`](https://pub.dev/packages/flutter_secure_storage), which wraps the key in
the Android Keystore. Never put it in `SharedPreferences`, a file, a log line, an analytics event,
or a crash report.

This project uses **v11**, where the defaults are already what you want — RSA-OAEP key wrapping with
AES-GCM data encryption, requiring API 23+. Pass no cipher options:

```dart
const storage = FlutterSecureStorage(aOptions: AndroidOptions());

await storage.write(key: 'bp_session_token', value: token);
final token = await storage.read(key: 'bp_session_token'); // null when absent or unreadable
```

Two notes specific to v11:

- `encryptedSharedPreferences` was **removed** in v10. Older tutorials and answers still pass
  `AndroidOptions(encryptedSharedPreferences: true)`; that no longer compiles, because Google
  deprecated the Jetpack Security library it depended on.
- `resetOnError` defaults to `true`, so an entry that cannot be decrypted (for example after a
  restore to a new device) is cleared rather than throwing. Treat a `null` read as "signed out" and
  send the user to the login screen — do not treat it as an error state.

Do not reach for `AndroidOptions.biometric()` for the session token. The user has already proven
identity with a password and a TOTP code, and it would add a biometric prompt on top of that while
raising the floor to API 28.

**Renewal.** While the token is still valid, extend it without re-entering the password or a TOTP
code:

```
POST /auth/session/renew      →  { "expiresAt": "2027-01-25T09:52:08.494Z" }
```

Renew on app resume when the stored `expiresAt` is within a few days. Renewal is native-only; a web
cookie session calling it gets `401`. An **already expired** session cannot be renewed — the guard
rejects it before the handler runs, and the user must sign in again.

**Ending a session.**

- `POST /auth/logout` revokes the presented token. Delete it from secure storage regardless of the
  response — logout is idempotent.
- `POST /auth/password/change` revokes **every** session for that account, including the caller's.
  Treat a success as "signed out everywhere" and return the user to the login screen.
- An administrator deactivating or changing the role of an account revokes its sessions immediately;
  the app will see `401` on its next call.

---

## 5. Error handling

Every error uses one envelope:

```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Insufficient stock for 20 litre bottle.",
    "requestId": "5df188b0-33db-4f35-91ae-fc6ee2e9c51b"
  }
}
```

`message` is safe to show to the user — it never contains raw input or internal detail. Log
`requestId`; it matches the server's `http.completed` log line for that request.

Validation failures (`400 VALIDATION_ERROR`) add `fieldErrors`, keyed by dotted field path, or
`_form` for whole-body problems. Real captured example for an invoice with a bad `requestId` and an
empty `lines` array:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Please correct the request fields.",
    "fieldErrors": {
      "requestId": ["Invalid value."],
      "lines": ["Invalid value."],
      "discount": ["Invalid value."]
    },
    "requestId": "34afcf75-53de-4713-9f06-6ac452b8cd2f"
  }
}
```

The messages are deliberately generic — the server will not echo submitted values back. Map the
field paths onto your form fields and show your own wording.

### Status codes

| Status | Meaning | What the app should do |
| --- | --- | --- |
| `400 VALIDATION_ERROR` | Schema rejection | Show field errors. **Never retry unchanged.** |
| `401 UNAUTHORIZED` | Missing, expired or revoked session | Try renew once; otherwise sign out and show login. |
| `403 FORBIDDEN` | No permission, or missing `X-BP-Client` on a write | Fix the header, or hide the action. Do not retry. |
| `404 NOT_FOUND` | Record gone | Refresh the list. Do not retry. |
| `409` (various codes) | Business rule conflict | Show `message` and stop. Do not retry. |
| `429 RATE_LIMITED` | Too many attempts | Back off, then allow a manual retry. |
| `503 DATABASE_UNAVAILABLE` | Database temporarily down | Retry with backoff. Safe. |

Conflict codes you will actually meet: `INSUFFICIENT_STOCK`, `INSUFFICIENT_FUNDS`, `OVERPAYMENT`,
`STALE_RECORD`, `INVALID_STATE`, `PAYMENTS_EXIST`, `REVERSAL_DATE`, `STOCK_DATE_CONFLICT`,
`OPENING_EXISTS`, `INACTIVE_RECORD`, `EMPLOYEE_DATE`, `REQUEST_REUSED`, `SELF_CHANGE`,
`TRANSACTION_CONFLICT`. Each is a deliberate business rule, not a bug — show the message.

---

## 6. Idempotency and retry behaviour

Every write that moves money or stock requires a client-generated `requestId` (UUID v4) in the body.
The server fingerprints `(action, body)` against that key:

- **Same key, same body** → the original result is replayed. Nothing is posted twice.
- **Same key, different body, or a different user** → `409 REQUEST_REUSED`.

This is what makes mobile networks safe. Generate the key **once, when the user taps save**, keep it
for the lifetime of that attempt, and reuse it for every retry of that same attempt. Generating a
new key on retry defeats the protection and will double-post.

Captured proof — the identical request sent twice returned the same invoice (`number: 45`, same
`id`), and stock moved only once:

```json
{ "requestId": "c9d56368-feb1-4681-bfe6-136380d1776d", "customerId": "...", "date": "2026-12-26",
  "draft": false, "lines": [{ "productId": "...", "quantity": 12, "rate": "450.00" }],
  "discount": "200.00", "charges": "0.00", "received": "2000.00", "accountId": "...",
  "notes": "Delivered by pickup" }
```

```dart
/// Holds one save attempt's key so every retry reuses it.
class PendingWrite {
  final String requestId = const Uuid().v4();
  final Map<String, dynamic> body;
  PendingWrite(Map<String, dynamic> fields) : body = {...fields} {
    body['requestId'] = requestId;
  }
}

Future<Response> submit(PendingWrite write, String path) async {
  const retryable = {408, 429, 502, 503, 504};
  for (var attempt = 0; ; attempt++) {
    try {
      final response = await dio.post(path, data: write.body);
      // 4xx other than 408/429 are terminal: the server rejected the request on its merits.
      if (response.statusCode! < 400 || !retryable.contains(response.statusCode)) return response;
      if (attempt >= 3) return response;
    } on DioException catch (e) {
      // A timeout or dropped connection may mean the write committed and the response was lost.
      // Retrying with the same requestId is the correct and safe action.
      final transient = e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError;
      if (!transient || attempt >= 3) rethrow;
    }
    await Future.delayed(Duration(milliseconds: 500 * (1 << attempt)));
  }
}
```

`GET` requests are naturally idempotent and can be retried freely.

**Do not build an offline write queue in this release.** Offline synchronisation is explicitly out
of scope; queued writes would need conflict resolution the backend does not yet define.

---

## 7. Pagination, filtering and sorting

List endpoints take `page` (from 1) and `pageSize` (1–100, default 20) as query parameters, and
return a `meta` block. Captured from `GET /sales/invoices?page=1&pageSize=2`:

```json
{
  "data": [ { "id": "a9eff057-...", "number": 45, "total": "5200", "state": "POSTED" } ],
  "meta": { "page": 1, "pageSize": 2, "total": 1, "totalPages": 1 }
}
```

Paginate with `page`/`totalPages`; there are no cursors. Every supported filter, sort key and
direction for each endpoint is enumerated in `openapi-v1.json` — for example
`GET /erp/transactions` accepts `kind`, `partyId`, `employeeId`, `productId`, `categoryId`,
`from`, `to`, `minAmount`, `maxAmount`, `search`, `sort` and `direction`.

Search is literal, not pattern-based: `%` and `_` are escaped server-side.

---

## 8. Money and dates — read this before writing any model

### Money

All monetary values are **exact decimal strings** in PKR. Never parse them into `double`; use
[`package:decimal`](https://pub.dev/packages/decimal) or integer paisa.

**The string form is not normalised, and this matters.** Values that come from the ORM are trimmed,
while values computed in SQL keep two decimal places. Both appeared in the same captured session:

| Source | Example field | Captured value |
| --- | --- | --- |
| ORM-backed record | `product.sellingPrice` | `"450"` |
| ORM-backed record | `product.costPrice` | `"310.5"` |
| ORM-backed record | `invoice.total` | `"5200"` |
| SQL-computed ledger | `entry.amount` | `"-2000.00"` |
| SQL-computed summary | `financial.sales` | `"5200.00"` |

So `"450"`, `"450.0"` and `"450.00"` all occur and all mean the same amount.

```dart
// Correct: value-equal regardless of trailing zeros.
Decimal money(String raw) => Decimal.parse(raw);
final isEqual = money('450') == money('450.00'); // true

// Wrong: never do either of these.
// final wrong = double.parse(raw);        // floating point on money
// final alsoWrong = a == b;               // string comparison of amounts
```

Always **send** money as a plain decimal string matching `^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$`
— for example `"450.00"` or `"0"`. No currency symbol, no thousands separator.

### Dates

Two distinct concepts, and they serialise differently:

- **Business date** — the Asia/Karachi business day, `YYYY-MM-DD`. This is what you *send*.
- **Timestamp** — UTC ISO-8601, e.g. `createdAt`, `postedAt`, `expiresAt`. Audit metadata only.

Business-date fields returned by ORM-backed records arrive as an ISO timestamp at UTC midnight
(`"date": "2026-12-26T00:00:00.000Z"`), while SQL-computed rows return the plain form
(`"date": "2026-12-26"`). Normalise on the way in, and never convert a business date through the
device's local timezone — a phone set to a different timezone would shift the business day.

```dart
/// Accepts both "2026-12-26" and "2026-12-26T00:00:00.000Z".
String businessDate(String raw) => raw.substring(0, 10);

/// Today in the business timezone, independent of the device timezone.
String todayInKarachi() {
  final karachi = DateTime.now().toUtc().add(const Duration(hours: 5)); // PKT = UTC+5, no DST
  return karachi.toIso8601String().substring(0, 10);
}
```

The server rejects a business date in the future, so a device clock running ahead will produce
`400 VALIDATION_ERROR` on the date field.

---

## 9. Permissions

Two roles. `GET /access/me` returns the caller's role and the exact permission strings it holds —
drive the UI from that response rather than hardcoding role names.

```json
{ "data": { "role": "SUPER_ADMIN", "permissions": ["account.read.self", "users.read", "users.write",
  "products.read", "products.write", "customers.read", "customers.write", "suppliers.read",
  "suppliers.write", "sales.read", "sales.write", "stock.read", "stock.write", "erp.read", "erp.write"] } }
```

- **OWNER** — all business permissions; no `users.*`.
- **SUPER_ADMIN** — the same, plus `users.read` and `users.write` for user administration and the
  audit history.

Hiding an action in the UI is a convenience, not a control: the server enforces every permission
independently and returns `403`. Note that `erp.read`/`erp.write` is one coarse scope covering
transactions, registers, settings and reports — there is no finer split today.

---

## 10. Documents and printing

There is **no server-side PDF or document rendering.** The web app prints through the browser, and
CSV/Excel export is built in the browser from paged API data. Neither mechanism is reusable from
Flutter.

For mobile, fetch the record (an invoice detail response contains everything needed: party name,
line items with the name, quantity and rate captured at posting time, discount, charges, total,
receipts) and render locally with a package such as `pdf` + `printing`. The data endpoints already
return every field the web documents display; only the rendering is client-side.

---

## 11. Worked example: issue an invoice with a part payment

Captured end-to-end. `POST /sales/invoices` with `draft: false` validates, deducts stock, snapshots
the unit cost, records the customer transaction and posts the immediate payment to the chosen
account — atomically.

Request:

```json
{
  "requestId": "c9d56368-feb1-4681-bfe6-136380d1776d",
  "customerId": "a38d3649-fe4c-4d94-ae4e-c7d815f647aa",
  "date": "2026-12-26",
  "draft": false,
  "lines": [{ "productId": "36a6584c-f2f5-4c12-a5a4-64fd543a9ee8", "quantity": 12, "rate": "450.00" }],
  "discount": "200.00",
  "charges": "0.00",
  "received": "2000.00",
  "accountId": "809c6e1f-187f-4156-9f8b-566774d56ee6",
  "notes": "Delivered by pickup"
}
```

Response `201` (abridged — `lines[].unitCost` is the cost snapshot taken at issue):

```json
{
  "data": {
    "id": "a9eff057-4723-4cc1-b985-ea2aa65a4e85",
    "number": 45,
    "customerName": "Al-Noor Traders",
    "date": "2026-12-26T00:00:00.000Z",
    "subtotal": "5400", "discount": "200", "charges": "0", "total": "5200",
    "received": "2000",
    "state": "POSTED",
    "lines": [{ "productName": "20 litre bottle", "quantity": 12, "rate": "450",
                "total": "5400", "unitCost": "310.5" }],
    "receipts": [{ "number": 32, "amount": "2000", "method": "CASH",
                   "account": { "name": "Factory cash" } }],
    "reversal": null
  }
}
```

Outstanding is `total - received`. A further payment uses `POST /sales/receipts`, capped at the
outstanding amount.

The customer ledger then reads (`GET /erp/ledgers/customers/{id}`), with a running balance:

```json
{
  "data": [
    { "date": "2026-12-26", "kind": "INVOICE",           "reference": "INV-45", "amount": "5200.00",  "balance": "5200.00" },
    { "date": "2026-12-26", "kind": "CUSTOMER_RECEIPT",  "reference": "REC-32", "amount": "-2000.00", "balance": "3200.00" },
    { "date": "2026-12-26", "kind": "CUSTOMER_RECEIPT",  "reference": "REC-33", "amount": "-1000.00", "balance": "2200.00" }
  ],
  "meta": { "page": 1, "pageSize": 20, "total": 3, "totalPages": 1 },
  "name": "Al-Noor Traders", "balance": "2200.00", "opening": "0"
}
```

A positive customer balance is a receivable; a negative one is a credit.

### Cancelling or reversing

Both invoices and ERP transactions now use **one** reversal model. A still-draft document is
cancelled in place (`state` becomes `CANCELLED`). A **posted** document is reversed by the server
creating a new linked document; the original keeps `state: "POSTED"` and gains a non-null
`reversal`. So the test for "has this been undone" is `reversal != null`, not a state check.
Reverse any payments first, or the call returns `409 PAYMENTS_EXIST`.

---

## 12. Dashboard

`GET /erp/reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD`, captured:

```json
{
  "data": {
    "financial": { "sales": "5200.00", "returns": "0", "discounts": "200.00", "purchases": "0",
                   "expenses": "0", "cogs": "3726.00", "gross": "1474.00", "net": "1474.00" },
    "positions": { "receivable": "2200.00", "payable": "0", "customerCredits": "0",
                   "supplierAdvances": "0", "invoiceCount": 1, "billCount": 0,
                   "cash": "53000.00", "bank": "0" },
    "stock": { "quantity": "188", "tracked": 1, "low": 0, "valuation": "58374.00" },
    "lowStock": [],
    "trend": [{ "date": "2026-12-26", "sales": "5200.00", "purchases": "0", "expenses": "0", "production": "0" }],
    "expenses": [],
    "cashFlow": [{ "label": "CUSTOMER_RECEIPT", "amount": "3000.00" }]
  }
}
```

**`cogs`, `gross`, `net` and `stock.valuation` are nullable on purpose.** When any sold line lacks a
recorded unit cost, or an in-stock product has no cost price, the server returns `null` rather than
a misleading number. The mobile UI must render "unavailable", not `0`. Do not substitute a zero.

There are no date presets on the server; compute Today / This week / This month / This year in the
app using the Asia/Karachi day, then send explicit `from` and `to`.

---

## 13. Generating a Dart client

`openapi-v1.json` is OpenAPI 3.1 with Zod-derived request schemas, so generators handle request
bodies and query parameters directly:

```powershell
npm run openapi:export
# then, e.g.
dart run build_runner build     # with openapi_generator, or use openapi-generator-cli
```

Two caveats worth knowing before you generate:

1. **Response bodies are typed as the envelope** (`{ data }` / `{ data, meta }`) with `data` left as
   a generic object. Entity fields are not individually modelled, because hand-written response
   schemas would silently drift from the ORM output. Write your model classes from the captured
   examples in this guide and from `GET` responses against your own data.
2. **Money and business dates are strings.** If your generator maps them to `double` or `DateTime`,
   override those fields to `String` and convert them with the helpers in section 8.

---

## 14. Known limitations in this release

- No production environment. `NODE_ENV=production` is rejected outright and the allowed web origins
  are hardcoded to the two local Vite ports. Development and staging only.
- No server-side document rendering, PDF, CSV or Excel (section 10).
- No offline synchronisation or write queue (section 6).
- No push notifications and no server-sent events; the app polls.
- Money and business-date strings are not normalised across endpoints (section 8). Parse
  defensively.
- `erp.read`/`erp.write` is a single coarse permission scope (section 9).
- All money- and stock-moving writes serialise behind one global advisory lock. Correct under
  concurrency, but it caps write throughput; expect queuing rather than failure under load.
