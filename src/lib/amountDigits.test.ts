import { describe, expect, it } from 'vitest';
import { amountDigits } from './amountDigits';

const show = (v: string) => amountDigits(v).map((r) => `${r.place}:${r.text}`);

describe('amountDigits', () => {
  it('cuts an amount into its three places, the rest plain', () => {
    expect(show('1567891')).toEqual([
      'plain:1,', 'hundred-thousands:5', 'thousands:67', 'plain:,', 'hundreds:891',
    ]);
    expect(show('1234567891').map((s) => s.split(':')[1]).join('')).toBe('1,234,567,891');
  });

  it('keeps a small amount and a fraction readable', () => {
    expect(show('25')).toEqual(['hundreds:25']);
    expect(show('0012.50')).toEqual(['hundreds:12', 'plain:.50']);
    expect(show('0')).toEqual(['hundreds:0']);
    expect(show('')).toEqual([]);
  });
});
