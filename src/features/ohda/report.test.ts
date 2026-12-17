import { describe, expect, it } from 'vitest';
import { periodRange, personReport, sectionReport, trusteeReport, type Movement } from './report';

const at = (d: string) => new Date(`${d}T12:00:00`).getTime();
const base: Movement = {
  kind: 'transfer', trusteeId: 'ali', trusteeName: 'علي', trusteeActive: true, otherId: null, otherName: null,
  otherRole: null, reason: null, amount: 0, held: 0, lent: 0, at: 0, note: null,
};
const moveIn = (d: string, amount: number, x: Partial<Movement> = {}): Movement => ({ ...base, amount, held: amount, at: at(d), ...x });
const moveOut = (d: string, amount: number, x: Partial<Movement> = {}): Movement =>
  ({ ...base, kind: 'payout', otherId: 'moh', otherName: 'محمد', otherRole: 'recipient', amount, held: -amount, at: at(d), ...x });
const loan = (d: string, amount: number): Movement => ({ ...base, kind: 'loan', amount, lent: amount, at: at(d) });
const fahd = { trusteeId: 'fahd', trusteeName: 'فهد' };

const moves: Movement[] = [
  moveIn('2026-11-20', 100_00),
  moveOut('2026-12-03', 30_00, { note: 'دواء' }),
  loan('2026-12-05', 20_00),
  moveOut('2026-12-06', 10_00, fahd),
];
const ALL = { from: null, to: null };
const DEC = { from: '2026-12-01', to: '2026-12-31' };
const texts = (rows: { text: string }[][]) => rows.map((r) => r.map((c) => c.text));

describe('periodRange', () => {
  it('crosses the year for last month', () => {
    expect(periodRange('lastMonth', ALL, new Date(2027, 0, 15))).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodRange('month', ALL, new Date(2026, 11, 17))).toEqual({ from: '2026-12-01', to: '2026-12-17' });
  });
});

describe('sectionReport', () => {
  it('adds up to the cash in the drawer', () => {
    const r = sectionReport(moves, ALL, 'YER');
    expect(texts(r.tables[0].rows)).toEqual([['علي', '100', '30', '70'], ['فهد', '0', '10', 'عليه 10']]);
    expect(r.tables[0].total?.map((c) => c.text)).toEqual(['المجموع', '100', '40', '60']);
    expect(r.summary.map((s) => s.value)).toEqual(['70', '10', '20', '40']);
  });

  it('carries the earlier balance into a period', () => {
    const r = sectionReport(moves, DEC, 'YER');
    expect(texts(r.tables[0].rows)[0]).toEqual(['علي', '100', '0', '30', '70']);
  });

  it('leaves out what happened after the period, and deleted senders', () => {
    const gone = moveIn('2026-11-01', 999_00, { trusteeId: 'x', trusteeActive: false });
    const r = sectionReport([...moves, gone], { from: null, to: '2026-11-30' }, 'YER');
    expect(texts(r.tables[0].rows)).toEqual([['علي', '100', '0', '100']]);
    expect(r.summary.at(-1)?.value).toBe('100');
  });

  it('shows loans taken, repaid and left, and an empty drawer that still adds up', () => {
    const qaid = { trusteeId: 'qaid', trusteeName: 'قايد' };
    const r = sectionReport([
      moveIn('2026-12-01', 395_00, qaid),
      moveOut('2026-12-02', 10_00, fahd),
      { ...loan('2026-12-03', 395_00), ...qaid },
      { ...loan('2026-12-04', 200_00), ...qaid, kind: 'repay', lent: -200_00 },
      moveOut('2026-12-04', 200_00, { ...qaid, otherId: 'qaid', otherName: 'قايد', otherRole: null }),
    ], ALL, 'YER');
    expect(texts(r.tables[1].rows)).toEqual([['قايد', '395', '200', '195']]);
    expect(r.summary.map((s) => s.value)).toEqual(['195', '10', '195', '10', '0']);
  });

  it('is empty, not broken, with no moves', () => {
    const r = sectionReport([], ALL, 'USD');
    expect(r.tables[0].rows).toEqual([]);
    expect(r.summary).toEqual([]);
  });
});

describe('trusteeReport', () => {
  it('keeps a running balance; a loan does not change it', () => {
    const r = trusteeReport(moves, { id: 'ali', name: 'علي' }, DEC, 'YER');
    expect(texts(r.tables[0].rows)).toEqual([
      ['', 'رصيد سابق', '', '100'],
      ['2026-12-03', 'صرف · محمد — دواء', '−30', '70'],
      ['2026-12-05', 'سلفة لي', '20', '70'],
    ]);
    expect(r.summary.at(-1)).toEqual({ label: 'المتبقي من عهدته', value: '70' });
  });
});

describe('personReport', () => {
  it('lists what a receiver got, and from whom', () => {
    const r = personReport(moves, { id: 'moh', name: 'محمد', role: 'recipient' }, ALL, 'YER');
    expect(texts(r.tables[0].rows)).toEqual([['2026-12-03', 'علي — دواء', '30'], ['2026-12-06', 'فهد', '10']]);
    expect(r.summary[0].value).toBe('40');
  });
});
