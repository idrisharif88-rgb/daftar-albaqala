// «العُهد» (Phase 50) — the money rules, with no database and no UI.
//
// Everything here works in INTEGER minor units and returns new values; the
// data layer (ohda.ts) reads the book, calls these, and writes the result.
// Keeping the arithmetic pure is what lets the tests below it prove the two
// promises the owner cares about: shares always add up to the cent, and a
// sender with nothing left is never charged while others still have money.

export interface Share {
  id: string;
  amount: number;
}

/**
 * Split `total` by `weights`, largest-remainder method: everyone gets the
 * floor of their exact share, and the cents left over go one by one to the
 * largest fractions (ties: earlier entry first). The parts always add up to
 * `total` exactly. A zero or negative weight gets nothing.
 */
export function splitByWeights(total: number, weights: number[]): number[] {
  if (!Number.isInteger(total) || total < 0) throw new Error('total must be a non-negative integer');
  const w = weights.map((x) => (x > 0 ? x : 0));
  const sum = w.reduce((a, b) => a + b, 0);
  if (sum === 0 || total === 0) return w.map(() => 0);
  const exact = w.map((x) => (total * x) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .filter(({ i }) => w[i] > 0)
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left === 0) break;
    out[i] += 1;
    left -= 1;
  }
  return out;
}

export interface TrusteeFunds {
  id: string;
  /** Money still held for him (−ledger balance). Negative = he owes the shop. */
  held: number;
  /** What the shop has already borrowed from him and not yet repaid. */
  lent: number;
}

/** Cash of his that is actually in the drawer: held minus what was borrowed. */
export const available = (t: TrusteeFunds): number => t.held - t.lent;

/**
 * The shop borrows `amount` from the pool (owner's rule, 2026-12-13):
 *   - split by what each sender has AVAILABLE; anyone at 0 or below takes no part;
 *   - when the pool runs dry, everyone gives all they have, and the extra is
 *     split by what was held for them (the shop then owes them more than it
 *     holds: «عليّ له»).
 * Returns only the non-zero shares, in input order.
 */
export function splitLoan(amount: number, trustees: TrusteeFunds[]): Share[] {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('amount must be a positive integer');
  const avail = trustees.map((t) => Math.max(0, available(t)));
  const pool = avail.reduce((a, b) => a + b, 0);
  let parts: number[];
  if (amount <= pool) {
    parts = splitByWeights(amount, avail);
  } else {
    const byHeld = trustees.map((t) => Math.max(0, t.held));
    // Nobody holds anything: the extra is shared equally among everyone listed.
    const weights = byHeld.some((x) => x > 0) ? byHeld : trustees.map(() => 1);
    const extra = splitByWeights(amount - pool, weights);
    parts = avail.map((a, i) => a + extra[i]);
  }
  return trustees.map((t, i) => ({ id: t.id, amount: parts[i] })).filter((s) => s.amount > 0);
}

/**
 * The shop repays `amount`: it goes back to the senders it was borrowed from,
 * in proportion to what is still owed to each. Repaying more than is owed is
 * refused — the extra would be a deposit, not a repayment.
 */
export function splitRepay(amount: number, trustees: Pick<TrusteeFunds, 'id' | 'lent'>[]): Share[] {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('amount must be a positive integer');
  const owed = trustees.map((t) => Math.max(0, t.lent));
  const total = owed.reduce((a, b) => a + b, 0);
  if (amount > total) throw new Error('repayment is larger than the loan');
  const parts = splitByWeights(amount, owed);
  return trustees.map((t, i) => ({ id: t.id, amount: parts[i] })).filter((s) => s.amount > 0);
}

/**
 * The shop repays `amount` of its loan straight into the sender's hand. The
 * cash never returns to the drawer, so it also leaves his عهدة: returns how
 * much does. Less than `amount` only when the shop had borrowed beyond what it
 * held for him — that part was never in his عهدة to begin with.
 */
export function handedOver(amount: number, t: Pick<TrusteeFunds, 'held' | 'lent'>): number {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('amount must be a positive integer');
  if (amount > t.lent) throw new Error('repayment is larger than the loan');
  return Math.min(amount, Math.max(0, t.held));
}

/** What one sender's page says, in numbers. */
export interface TrusteeView {
  /** Money still held for him; 0 when he owes the shop. */
  held: number;
  /** He has been paid more than he sent: «عليه لي». */
  owesShop: number;
  /** Borrowed by the shop from his money: «منها سلفة عند المتجر». */
  lent: number;
  /** The shop borrowed more than it holds for him: «عليّ له». */
  shopOwesExtra: number;
}

export function trusteeView(t: TrusteeFunds): TrusteeView {
  return {
    held: Math.max(0, t.held),
    owesShop: Math.max(0, -t.held),
    lent: Math.max(0, t.lent),
    shopOwesExtra: Math.max(0, t.lent - Math.max(0, t.held)),
  };
}

/** The pool, for «مجموع العُهد». */
export interface PoolView {
  /** Everything held for senders who still have money. */
  held: number;
  /** What senders below 0 owe the shop together. */
  owedToShop: number;
  /** What the shop has borrowed and not repaid. */
  lent: number;
  /** Cash of theirs that should be in the drawer: held − owed − lent, never below 0. */
  cash: number;
  /** Below 0, part 1: paid from the shop's own pocket for senders who owe it. */
  pocket: number;
  /** Below 0, part 2: borrowed beyond everything held for them. */
  overLent: number;
}

export function poolView(trustees: TrusteeFunds[]): PoolView {
  const held = trustees.reduce((a, t) => a + Math.max(0, t.held), 0);
  const owedToShop = trustees.reduce((a, t) => a + Math.max(0, -t.held), 0);
  const lent = trustees.reduce((a, t) => a + Math.max(0, t.lent), 0);
  const cash = held - owedToShop - lent;
  const overLent = Math.max(0, lent - held);
  return { held, owedToShop, lent, cash: Math.max(0, cash), overLent, pocket: Math.max(0, -cash - overLent) };
}
