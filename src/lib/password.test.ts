import { describe, expect, it } from 'vitest';
import { validPassword } from './password';

describe('validPassword (same rule as the server)', () => {
  it('needs 8+ chars, a digit and a symbol; Arabic counts', () => {
    for (const ok of ['shop-2026', 'abc12345!', 'كلمة_سر٣٣٣٣', 'مرور 2026']) expect(validPassword(ok)).toBe(true);
    for (const bad of ['short1!', 'abcdefgh', 'abcdefg1', 'abcdefg!', '12345678', '']) expect(validPassword(bad)).toBe(false);
  });
});
