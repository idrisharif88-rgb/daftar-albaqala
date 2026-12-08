// The rule for every NEW password — the same as the server's
// (server/src/auth/password.ts). Login never checks it: old passwords work.

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Shown under the password field and as the error. */
export const PASSWORD_HINT = '8 أحرف على الأقل، فيها رقم ورمز مثل - أو @';

export function validPassword(v: string): boolean {
  const n = [...v].length;
  if (n < PASSWORD_MIN || n > PASSWORD_MAX) return false;
  return /\p{Nd}/u.test(v) && /[^\p{L}\p{N}]/u.test(v);
}
