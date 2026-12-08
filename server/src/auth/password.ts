// The ONE password rule for every NEW password: sign-up, reset by code, the
// Watcher setting one, an owner setting a staff member's. Login never checks
// it, so passwords made under the old rule (6+ characters) keep working.
//
// 🧩 Server concept: length beats complexity, but a short all-digits password
// (a birthday, the phone number) is what gets guessed first. 8+ characters
// with a digit and a symbol rules those out. Arabic letters and Arabic-Indic
// digits count (\p{…} classes), so nobody is forced onto a Latin keyboard.

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128; // bcrypt reads only the first 72 bytes; a cap also bounds the hashing work

export const PASSWORD_ERROR = `password must be ${PASSWORD_MIN}–${PASSWORD_MAX} characters with a digit and a symbol`;

/** True when `v` may be set as a new password. */
export function validPassword(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const n = [...v].length;
  if (n < PASSWORD_MIN || n > PASSWORD_MAX) return false;
  return /\p{Nd}/u.test(v) && /[^\p{L}\p{N}]/u.test(v);
}
