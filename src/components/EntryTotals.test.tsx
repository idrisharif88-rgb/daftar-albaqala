import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import EntryTotals from './EntryTotals';
import MoneyArrow from './MoneyArrow';
import { DEFAULT_RATES } from '../data/currencies';

// Phase 45 — the payment-bar card and the ▼ / ▲ triangles.

const card = (role: string, debt: number, payment: number) => render(
  <EntryTotals role={role} rates={DEFAULT_RATES}
    totals={[{ currency: 'YER', debt, payment }]}
    balances={[{ currency: 'YER', minor: debt - payment }]} />,
).container;

describe('EntryTotals (payment bar)', () => {
  it('customer: what is left in red, the paid share as a bar and a %', () => {
    const c = card('customer', 4_500_000, 3_000_000);
    expect(c.querySelector('.pay-card__amount--owed')?.textContent).toContain('15,000');
    expect(c.querySelector('.pay-card__pct')?.textContent).toBe('67%');
    expect((c.querySelector('.pay-card__fill') as HTMLElement).style.width).toBe('67%');
    expect(c.querySelector('.pay-card__owed')?.textContent).toContain('45,000');
    expect(c.querySelector('.pay-card__paid')?.textContent).toContain('30,000');
  });

  it('supplier: the debt-growing entry is the stored "payment" — read the role way', () => {
    // A صاحب متجر: 'payment' grows what the owner owes, 'debt' settles it.
    const c = card('supplier', 1_000_000, 4_000_000);
    expect(c.querySelector('.pay-card__owed')?.textContent).toContain('40,000');
    expect(c.querySelector('.pay-card__paid')?.textContent).toContain('10,000');
    expect(c.querySelector('.pay-card__amount--owed')?.textContent).toContain('30,000');
  });

  it('settled reads «مسدد»; paid more than owed turns green and caps at 100%', () => {
    expect(card('customer', 500_000, 500_000).querySelector('.pay-card__amount--settled')?.textContent).toBe('مسدد');
    const over = card('customer', 500_000, 700_000);
    expect(over.querySelector('.pay-card__amount--over')?.textContent).toContain('2,000');
    expect(over.querySelector('.pay-card__pct')?.textContent).toBe('100%');
  });

  it('no history at all: «مسدد», no bar', () => {
    const c = render(<EntryTotals role="customer" totals={[]} balances={[]} rates={DEFAULT_RATES} />).container;
    expect(c.textContent).toBe('مسدد');
    expect(c.querySelector('.pay-card__bar')).toBeNull();
  });
});

describe('MoneyArrow', () => {
  it('a growing debt points DOWN (red class), a payment UP', () => {
    const down = render(<MoneyArrow grows />).container;
    const up = render(<MoneyArrow grows={false} />).container;
    expect(down.querySelector('.money-arrow--grows path')?.getAttribute('d')).toBe('M12 18L5.5 8h13z');
    expect(up.querySelector('.money-arrow--settles path')?.getAttribute('d')).toBe('M12 6l6.5 10h-13z');
  });

  it('carries its label for screen readers, else hides from them', () => {
    const labelled = render(<MoneyArrow grows label="تسجيل دين" />).container;
    expect(labelled.querySelector('svg')?.getAttribute('aria-label')).toBe('تسجيل دين');
    expect(render(<MoneyArrow grows />).container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});
