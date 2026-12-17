import { currencyDef, type CurrencyCode } from '../../data/currencies';
import { formatMinor } from '../../data/money';
import { arabicDate } from '../club/messages';
import { poolView, trusteeView } from './math';
import { localDay } from './messages';
import type { OhdaKind } from './ohda';

// «العُهد» reports — pure: moves in, a printable document out.
//
// The screen (OhdaReport.tsx) and the PDF (reportPdf.ts) both draw the same
// ReportDoc, so what is printed is always what was on the screen.

export interface Movement {
  /** 'ledger' = a book entry with no ohda row (e.g. a correction). */
  kind: OhdaKind | 'ledger';
  trusteeId: string;
  trusteeName: string;
  /** False once the sender was deleted: out of the section's totals. */
  trusteeActive: boolean;
  otherId: string | null;
  otherName: string | null;
  otherRole: 'recipient' | 'tenant' | null;
  /** Why he was handed his own money; null for every other move. */
  reason: string | null;
  /** Minor units, always positive. */
  amount: number;
  /** Change in what is held for the sender (+ in, − out, 0 for a loan). */
  held: number;
  /** Change in what the shop has borrowed from him. */
  lent: number;
  /** Epoch ms. */
  at: number;
  note: string | null;
}

export type PeriodKey = 'all' | 'month' | 'lastMonth' | 'custom';
/** Local days «YYYY-MM-DD», both inclusive; null = open. */
export interface Period { from: string | null; to: string | null }

export interface ReportColumn { title: string; weight: number; num?: boolean }
export interface ReportCell { text: string; tone?: 'red' | 'green' }
export interface ReportTable {
  heading?: string;
  columns: ReportColumn[];
  rows: ReportCell[][];
  total?: ReportCell[];
}
export interface ReportDoc {
  title: string;
  subtitle: string;
  tables: ReportTable[];
  /** Label / value lines; the last one is the result. */
  summary: { label: string; value: string }[];
}

const KIND_AR: Record<Movement['kind'], string> = {
  transfer: 'حوالة', rent: 'إيجار', payout: 'صرف', loan: 'سلفة لي', repay: 'سداد سلفة', ledger: 'قيد في الدفتر',
};

export function periodRange(key: PeriodKey, custom: Period, now = new Date()): Period {
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (key) {
    case 'all': return { from: null, to: null };
    case 'month': return { from: localDay(new Date(y, m, 1)), to: localDay(now) };
    case 'lastMonth': return { from: localDay(new Date(y, m - 1, 1)), to: localDay(new Date(y, m, 0)) };
    case 'custom': return custom;
  }
}

export function periodLabel({ from, to }: Period): string {
  if (from && to) return from === to ? arabicDate(from) : `من ${arabicDate(from)} إلى ${arabicDate(to)}`;
  if (from) return `من ${arabicDate(from)}`;
  if (to) return `حتى ${arabicDate(to)}`;
  return 'كل الفترة';
}

const cell = (text: string, tone?: ReportCell['tone']): ReportCell => ({ text, tone });
const money = (minor: number) => cell(formatMinor(minor));
/** A standing: «عليه 40,000» below zero, never a minus sign. */
const standing = (minor: number) => (minor < 0 ? cell(`عليه ${formatMinor(-minor)}`, 'red') : money(minor));
const sum = (list: Movement[], pick: (m: Movement) => number) => list.reduce((a, m) => a + pick(m), 0);
const subtitle = (p: Period, currency: CurrencyCode) => `${periodLabel(p)} · ${currencyDef(currency).longAr}`;
const takenOf = (l: Movement[]) => sum(l, (m) => Math.max(0, m.lent));
const repaidOf = (l: Movement[]) => sum(l, (m) => Math.max(0, -m.lent));
const day = (at: number) => localDay(new Date(at));

/** The moves before the period, inside it, and everything up to its end. */
function slice(moves: Movement[], { from, to }: Period) {
  const before = from ? moves.filter((m) => day(m.at) < from) : [];
  const inside = moves.filter((m) => (!from || day(m.at) >= from) && (!to || day(m.at) <= to));
  return { before, inside, upTo: [...before, ...inside] };
}

function groupBy(moves: Movement[], key: (m: Movement) => string): Map<string, Movement[]> {
  const out = new Map<string, Movement[]>();
  for (const m of moves) {
    const list = out.get(key(m));
    if (list) list.push(m);
    else out.set(key(m), [m]);
  }
  return out;
}

/** Receivers or tenants, each with one total. */
function peopleTable(inside: Movement[], role: 'recipient' | 'tenant'): ReportTable | null {
  const groups = [...groupBy(inside.filter((m) => m.otherRole === role && m.otherId), (m) => m.otherId!).values()];
  if (groups.length === 0) return null;
  return {
    heading: role === 'recipient' ? 'المستلمون' : 'المستأجرون',
    columns: [
      { title: 'الاسم', weight: 3 },
      { title: 'عدد المرات', weight: 1, num: true },
      { title: role === 'recipient' ? 'استلم' : 'دفع', weight: 2, num: true },
    ],
    rows: groups.map((g) => [cell(g[0].otherName ?? ''), cell(String(g.length)), money(sum(g, (m) => m.amount))]),
    total: [cell('المجموع'), cell(String(groups.flat().length)), money(sum(groups.flat(), (m) => m.amount))],
  };
}

/** «تقرير العُهد»: every sender, the receivers and tenants, and the cash sum. */
export function sectionReport(all: Movement[], period: Period, currency: CurrencyCode): ReportDoc {
  const { before, inside, upTo } = slice(all.filter((m) => m.trusteeActive), period);
  const inOf = (l: Movement[]) => sum(l, (m) => Math.max(0, m.held));
  const outOf = (l: Movement[]) => sum(l, (m) => Math.max(0, -m.held));
  const people = [...groupBy(upTo, (m) => m.trusteeId)].map(([id, moves]) => ({
    id, name: moves[0].trusteeName,
    opening: sum(before.filter((m) => m.trusteeId === id), (m) => m.held),
    inside: inside.filter((m) => m.trusteeId === id),
    held: sum(moves, (m) => m.held),
    lent: sum(moves, (m) => m.lent),
  })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));

  const opening = period.from !== null;
  const senders: ReportTable = {
    heading: 'أصحاب العُهد',
    columns: [
      { title: 'الاسم', weight: 3 },
      ...(opening ? [{ title: 'رصيد سابق', weight: 2, num: true }] : []),
      { title: 'استلام', weight: 2, num: true },
      { title: 'صرف', weight: 2, num: true },
      { title: 'الرصيد', weight: 2, num: true },
    ],
    rows: people.map((p) => [
      cell(p.name), ...(opening ? [standing(p.opening)] : []),
      money(inOf(p.inside)), money(outOf(p.inside)), standing(p.held),
    ]),
    total: people.length === 0 ? undefined : [
      cell('المجموع'), ...(opening ? [standing(sum(before, (m) => m.held))] : []),
      money(inOf(inside)), money(outOf(inside)), standing(sum(upTo, (m) => m.held)),
    ],
  };

  const borrowers = people.filter((p) => p.lent !== 0 || p.inside.some((m) => m.lent !== 0));
  const loans: ReportTable | null = borrowers.length === 0 ? null : {
    heading: 'السلف التي أخذتها',
    columns: [
      { title: 'من عهدة', weight: 3 },
      ...(opening ? [{ title: 'سلفة سابقة', weight: 2, num: true }] : []),
      { title: 'أخذت', weight: 2, num: true },
      { title: 'سددت', weight: 2, num: true },
      { title: 'الباقي عليك', weight: 2, num: true },
    ],
    rows: borrowers.map((p) => [
      cell(p.name), ...(opening ? [money(p.lent - sum(p.inside, (m) => m.lent))] : []),
      money(takenOf(p.inside)), money(repaidOf(p.inside)), money(p.lent),
    ]),
    total: [
      cell('المجموع'), ...(opening ? [money(sum(before, (m) => m.lent))] : []),
      money(takenOf(inside)), money(repaidOf(inside)), money(sum(upTo, (m) => m.lent)),
    ],
  };

  const pool = poolView(people);
  return {
    title: 'تقرير العُهد',
    subtitle: subtitle(period, currency),
    tables: [senders, loans, peopleTable(inside, 'recipient'), peopleTable(inside, 'tenant')]
      .filter((t): t is ReportTable => t !== null),
    summary: people.length === 0 ? [] : [
      { label: 'مجموع العُهد', value: formatMinor(pool.held) },
      { label: 'ناقص: عليهم لك', value: formatMinor(pool.owedToShop) },
      { label: 'ناقص: سلف عليك', value: formatMinor(pool.lent) },
      ...(pool.pocket ? [{ label: 'زائد: دفعته من جيبك عمّن عليهم لك', value: formatMinor(pool.pocket) }] : []),
      ...(pool.overLent ? [{ label: 'زائد: أخذته فوق عُهدهم', value: formatMinor(pool.overLent) }] : []),
      { label: 'المفروض في الدرج الآن', value: formatMinor(pool.cash) },
    ],
  };
}

/** One sender's statement, with the running balance after every move. */
export function trusteeReport(
  all: Movement[], who: { id: string; name: string }, period: Period, currency: CurrencyCode,
): ReportDoc {
  const { before, inside, upTo } = slice(all.filter((m) => m.trusteeId === who.id), period);
  let running = sum(before, (m) => m.held);
  const rows: ReportCell[][] = [];
  if (period.from) rows.push([cell(''), cell('رصيد سابق'), cell(''), standing(running)]);
  for (const m of inside) {
    running += m.held;
    const what = [KIND_AR[m.kind], m.otherName, m.reason].filter(Boolean).join(' · ');
    rows.push([
      cell(day(m.at)),
      cell(m.note ? `${what} — ${m.note}` : what),
      m.held > 0 ? cell(`+${formatMinor(m.amount)}`, 'green') : m.held < 0 ? cell(`−${formatMinor(m.amount)}`, 'red') : money(m.amount),
      standing(running),
    ]);
  }
  const v = trusteeView({ id: who.id, held: running, lent: sum(upTo, (m) => m.lent) });
  return {
    title: `كشف عهدة: ${who.name}`,
    subtitle: subtitle(period, currency),
    tables: [{
      columns: [
        { title: 'التاريخ', weight: 2, num: true }, { title: 'الحركة', weight: 4 },
        { title: 'المبلغ', weight: 2, num: true }, { title: 'الرصيد', weight: 2, num: true },
      ],
      rows,
    }],
    summary: [
      { label: 'مجموع الاستلام', value: formatMinor(sum(inside, (m) => Math.max(0, m.held))) },
      { label: 'مجموع الصرف', value: formatMinor(sum(inside, (m) => Math.max(0, -m.held))) },
      ...(upTo.some((m) => m.lent !== 0) ? [
        { label: 'سلف أخذها المتجر منه', value: formatMinor(takenOf(upTo)) },
        { label: 'سدد منها', value: formatMinor(repaidOf(upTo)) },
        { label: 'الباقي له على المتجر', value: formatMinor(v.lent) },
      ] : []),
      v.owesShop
        ? { label: 'عليه للمتجر', value: formatMinor(v.owesShop) }
        : { label: 'المتبقي من عهدته', value: formatMinor(v.held) },
    ],
  };
}

/** A receiver's or tenant's statement: what he got / paid, and through whom. */
export function personReport(
  all: Movement[], who: { id: string; name: string; role: 'recipient' | 'tenant' }, period: Period, currency: CurrencyCode,
): ReportDoc {
  const { inside } = slice(all.filter((m) => m.otherId === who.id), period);
  const tenant = who.role === 'tenant';
  return {
    title: `كشف ${tenant ? 'مستأجر' : 'مستلم'}: ${who.name}`,
    subtitle: subtitle(period, currency),
    tables: [{
      columns: [
        { title: 'التاريخ', weight: 2, num: true }, { title: tenant ? 'لعهدة' : 'من عهدة', weight: 4 },
        { title: 'المبلغ', weight: 2, num: true },
      ],
      rows: inside.map((m) => [
        cell(day(m.at)), cell(m.note ? `${m.trusteeName} — ${m.note}` : m.trusteeName), money(m.amount),
      ]),
    }],
    summary: [{ label: tenant ? 'مجموع ما دفع' : 'مجموع ما استلم', value: formatMinor(sum(inside, (m) => m.amount)) }],
  };
}
