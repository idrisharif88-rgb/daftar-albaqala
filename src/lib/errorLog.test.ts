import { describe, expect, test } from 'vitest';
import { deviceLabel, scrub } from './errorLog';

describe('errorLog', () => {
  test('scrub hides tokens and phone numbers, keeps short numbers', () => {
    const out = scrub('Bearer abc.def ?token=xyz call 0791234567 at line 42');
    expect(out).not.toContain('abc.def');
    expect(out).not.toContain('xyz');
    expect(out).not.toContain('0791234567');
    expect(out).toContain('line 42');
  });
  test('deviceLabel reads the model from an Android WebView', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 10; SM-N960F Build/QP1A.190711.020; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36';
    expect(deviceLabel(ua)).toBe('SM-N960F · Android 10');
    expect(deviceLabel('Mozilla/5.0 (X11; Linux x86_64) Firefox/120.0')).toBe('Firefox');
  });
});
