import * as argon2 from 'argon2';

// OWASP minimum is 19 MiB / 2 passes / 1 lane. Use 64 MiB / 3 / 1 here;
// measure on deployment hardware before enabling public authentication.
export const PASSWORD_HASH_OPTIONS = Object.freeze({
  type: argon2.argon2id,
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 1,
  hashLength: 32,
});

export function assertNewPassword(password: unknown): asserts password is string {
  if (typeof password !== 'string' || password.length > 256) throw new Error('Password must contain 15 to 128 characters.');
  const length = [...password].length;
  if (length < 15 || length > 128 || /[\u0000-\u001f\u007f-\u009f]/u.test(password)) {
    throw new Error('Password must contain 15 to 128 characters without control characters.');
  }
}

export async function hashPassword(password: string): Promise<string> {
  assertNewPassword(password);
  // The library generates a fresh random salt and encodes parameters in PHC format.
  return argon2.hash(password, PASSWORD_HASH_OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  if (!hash.startsWith('$argon2id$') || typeof password !== 'string' || password.length > 256 || [...password].length > 128) return false;
  // Do not catch native runtime errors here: callers must fail closed, not hide failures.
  return argon2.verify(hash, password);
}
