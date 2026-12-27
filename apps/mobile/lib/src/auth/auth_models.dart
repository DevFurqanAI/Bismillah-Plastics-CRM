/// The signed-in account, from `data` on /auth/mfa/verify and /auth/me.
class Identity {
  const Identity({
    required this.id,
    required this.email,
    required this.displayName,
    required this.role,
    required this.isActive,
    this.mustChangePassword = false,
  });

  final String id;
  final String email;
  final String displayName;
  final String role;
  final bool isActive;

  /// The password was set by an administrator, and nothing else is allowed
  /// until this person has replaced it.
  final bool mustChangePassword;

  bool get isSuperAdmin => role == 'SUPER_ADMIN';

  factory Identity.fromJson(Map<String, dynamic> json) => Identity(
    id: json['id'] as String? ?? '',
    email: json['email'] as String? ?? '',
    displayName: json['displayName'] as String? ?? '',
    role: json['role'] as String? ?? '',
    isActive: json['isActive'] as bool? ?? false,
    mustChangePassword: json['mustChangePassword'] as bool? ?? false,
  );
}

/// Whether the pending MFA challenge is enrolling a new authenticator or
/// verifying an existing one.
enum ChallengeKind { enroll, verify }

/// A short-lived MFA challenge. Not a session: it grants no access and expires
/// five minutes after /auth/login.
class MfaChallenge {
  const MfaChallenge({
    required this.kind,
    required this.challenge,
    required this.expiresAt,
    this.setupKey,
  });

  final ChallengeKind kind;
  final String challenge;
  final DateTime expiresAt;

  /// Base32 TOTP secret, returned once, only when [kind] is
  /// [ChallengeKind.enroll]. Never persist or log it.
  final String? setupKey;

  bool get isEnrollment => kind == ChallengeKind.enroll;

  factory MfaChallenge.fromJson(Map<String, dynamic> json) => MfaChallenge(
    kind: json['kind'] == 'enroll'
        ? ChallengeKind.enroll
        : ChallengeKind.verify,
    challenge: json['challenge'] as String? ?? '',
    expiresAt:
        DateTime.tryParse(json['expiresAt'] as String? ?? '')?.toUtc() ??
        DateTime.now().toUtc(),
    setupKey: json['setupKey'] as String?,
  );

  /// The URI an authenticator app scans. Built client-side; the server has no
  /// QR endpoint. The app lists the entry as "Bismillah Plastics CRM (email)",
  /// as the web client does. Parameters match the server's TOTP implementation:
  /// SHA-1, 6 digits, 30-second period.
  String otpauthUri(String email) {
    final label = Uri.encodeComponent('Bismillah Plastics CRM:$email');
    final issuer = Uri.encodeComponent('Bismillah Plastics CRM');
    return 'otpauth://totp/$label'
        '?secret=$setupKey&issuer=$issuer'
        '&algorithm=SHA1&digits=6&period=30';
  }
}

/// The result of completing a challenge: the account plus the bearer token to
/// store. Web clients get a cookie instead and never see a token.
class AuthSession {
  const AuthSession({
    required this.token,
    required this.expiresAt,
    required this.identity,
  });

  final String token;
  final DateTime expiresAt;
  final Identity identity;

  factory AuthSession.fromJson(Map<String, dynamic> json) => AuthSession(
    token: json['token'] as String? ?? '',
    expiresAt:
        DateTime.tryParse(json['expiresAt'] as String? ?? '')?.toUtc() ??
        DateTime.now().toUtc(),
    identity: Identity.fromJson(
      (json['data'] as Map?)?.cast<String, dynamic>() ?? const {},
    ),
  );
}

/// A place this account is signed in.
class DeviceSession {
  const DeviceSession({
    required this.id,
    required this.isPhone,
    required this.createdAt,
    required this.isCurrent,
  });

  final String id;
  final bool isPhone;
  final DateTime createdAt;
  final bool isCurrent;

  factory DeviceSession.fromJson(Map<String, dynamic> json) => DeviceSession(
    id: json['id'] as String,
    isPhone: json['clientType'] == 'NATIVE',
    createdAt: DateTime.parse(json['createdAt'] as String),
    isCurrent: json['current'] as bool? ?? false,
  );
}
