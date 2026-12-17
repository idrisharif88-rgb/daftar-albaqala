import { describe, expect, it } from 'vitest';
import {
  handedOver, splitByWeights, splitLoan, splitRepay, trusteeView, poolView, type TrusteeFunds,
} from './math';

const sum = (xs: { amount: number }[]) => xs.reduce((a, s) => a + s.amount, 0);
const t = (id: string, held: number, lent = 0): TrusteeFunds => ({ id, held, lent });

// Small deterministic generator, so a failing case can be replayed.
function rng(seed: number) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2 ** 31; return s / 2 ** 31; };
}

describe('splitByWeights', () => {
  it('adds up exactly and hands leftover cents to the largest fractions', () => {
    expect(splitByWeights(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(splitByWeights(10, [0, 5, 5])).toEqual([0, 5, 5]);
    expect(splitByWeights(7, [-3, 0])).toEqual([0, 0]);
  });
});

describe('splitLoan', () => {
  it('splits by what each sender has available; someone at 0 gives nothing', () => {
    const shares = splitLoan(60000, [t('saleh', 80000), t('hassan', 30000), t('omar', 10000), t('salem', 0)]);
    expect(shares).toEqual([
      { id: 'saleh', amount: 40000 }, { id: 'hassan', amount: 15000 }, { id: 'omar', amount: 5000 },
    ]);
  });

  it('uses what is left after earlier loans, not what is held', () => {
    const shares = splitLoan(1000, [t('a', 2000, 2000), t('b', 2000)]);
    expect(shares).toEqual([{ id: 'b', amount: 1000 }]);
  });

  it('past the whole pool: everyone gives all, the extra is split by what is held', () => {
    const shares = splitLoan(130000, [t('saleh', 80000), t('hassan', 30000), t('omar', 10000), t('salem', 0)]);
    expect(sum(shares)).toBe(130000);
    // 120,000 available + 10,000 extra split 8:3:1
    expect(shares).toEqual([
      { id: 'saleh', amount: 86667 }, { id: 'hassan', amount: 32500 }, { id: 'omar', amount: 10833 },
    ]);
  });

  it('nobody holds anything: the loan is shared equally', () => {
    expect(splitLoan(100, [t('a', 0), t('b', -500)])).toEqual([{ id: 'a', amount: 50 }, { id: 'b', amount: 50 }]);
  });

  it('property: exact sum, no negative share, nobody empty charged while the pool has money', () => {
    const r = rng(7);
    for (let n = 0; n < 500; n++) {
      const people = Array.from({ length: 1 + Math.floor(r() * 7) }, (_, i) =>
        t(`p${i}`, Math.floor(r() * 200000) - 40000, Math.floor(r() * 30000)));
      const pool = people.reduce((a, p) => a + Math.max(0, p.held - p.lent), 0);
      const amount = 1 + Math.floor(r() * 250000);
      const shares = splitLoan(amount, people);
      expect(sum(shares)).toBe(amount);
      expect(shares.every((s) => s.amount > 0)).toBe(true);
      if (amount <= pool) {
        for (const s of shares) {
          const p = people.find((x) => x.id === s.id)!;
          expect(s.amount).toBeLessThanOrEqual(p.held - p.lent);
        }
      }
    }
  });
});

describe('splitRepay', () => {
  it('returns the money to whom it was borrowed from, by what is owed', () => {
    expect(splitRepay(300, [t('a', 0, 200), t('b', 0, 100), t('c', 0, 0)]))
      .toEqual([{ id: 'a', amount: 200 }, { id: 'b', amount: 100 }]);
    expect(sum(splitRepay(101, [t('a', 0, 1), t('b', 0, 1000)]))).toBe(101);
  });

  it('refuses more than is owed', () => {
    expect(() => splitRepay(301, [t('a', 0, 300)])).toThrow();
  });
});

describe('handedOver', () => {
  it('leaves his عهدة too, so what the shop owes drops once, not twice', () => {
    expect(handedOver(200, { held: 395, lent: 395 })).toBe(200);
    expect(poolView([t('qaid', 395 - 200, 395 - 200)]).cash).toBe(0);
  });

  it('never takes him below zero when the shop had borrowed beyond his money', () => {
    expect(handedOver(150, { held: 100, lent: 150 })).toBe(100);
    expect(handedOver(50, { held: -10, lent: 50 })).toBe(0);
  });

  it('refuses more than the loan', () => {
    expect(() => handedOver(201, { held: 500, lent: 200 })).toThrow();
  });
});

describe('views', () => {
  it('a sender paid beyond his money owes the shop', () => {
    expect(trusteeView(t('a', -45000))).toEqual({ held: 0, owesShop: 45000, lent: 0, shopOwesExtra: 0 });
  });

  it('a loan larger than what is held shows what the shop owes on top', () => {
    expect(trusteeView(t('a', 1000, 1500))).toEqual({ held: 1000, owesShop: 0, lent: 1500, shopOwesExtra: 500 });
  });

  it('the pool: cash = held − owed to the shop − lent', () => {
    expect(poolView([t('a', 150000, 20000), t('b', 120000), t('c', -45000)]))
      .toEqual({ held: 270000, owedToShop: 45000, lent: 20000, cash: 205000, pocket: 0, overLent: 0 });
  });

  it('an empty drawer says why: paid for someone who owes, or borrowed beyond the pool', () => {
    // The owner's own book, 2026-12-17: all of one sender's money borrowed, another 10 below zero.
    expect(poolView([t('qaid', 195, 195), t('khalid', -10)]))
      .toEqual({ held: 195, owedToShop: 10, lent: 195, cash: 0, pocket: 10, overLent: 0 });
    expect(poolView([t('a', 100, 150), t('b', -10)])).toMatchObject({ cash: 0, pocket: 10, overLent: 50 });
  });
});
