import { formatAmountFull, type CurrencyCode } from '../../data/currencies';
import { arabicDate } from '../club/messages';

// «العُهد» messages (Phase 50). WhatsApp gets the emoji; the SMS carries the
// same lines without them. Dates by hand, Latin digits (CLAUDE.md rule).

export interface Messages { whatsapp: string; sms: string }

function pack(lines: (string | null | false)[]): Messages {
  const whatsapp = lines.filter((l): l is string => typeof l === 'string').join('\n');
  const sms = whatsapp
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]|\u{FE0F}/gu, '')
    .split('\n').map((l) => l.trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
  return { whatsapp, sms };
}

/** The header line «emoji shop»; dropped when the shop has no name yet. */
const head = (emoji: string, shop: string) => (shop.trim() ? `${emoji} ${shop.trim()}` : null);

const pad = (n: number) => String(n).padStart(2, '0');
/** A local calendar day «YYYY-MM-DD» for `arabicDate`. */
export const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * The sender's standing after a move, from his side:
 *   held > 0  → «الرصيد المتبقي في عهدتك»
 *   held < 0  → he was paid beyond his money: «عليك لنا … (ملتزم بالسداد)»
 */
export function standingLine(heldAfter: number, currency: CurrencyCode): string {
  if (heldAfter > 0) return `الرصيد المتبقي في عهدتك: ${formatAmountFull(heldAfter, currency)}`;
  if (heldAfter < 0) return `عليك لنا: ${formatAmountFull(-heldAfter, currency)} (ملتزم بالسداد)`;
  return 'الرصيد: انتهت عهدتك ✅';
}

/** Proof for the receiver: what he got, from whose عهدة. */
export function payoutReceipt(o: {
  shop: string; trusteeName: string; amount: number; currency: CurrencyCode; day?: string;
}): Messages {
  return pack([
    head('🧾', o.shop),
    'إيصال استلام',
    `استلمتَ مبلغ ${formatAmountFull(o.amount, o.currency)} ✅`,
    `من عهدة: ${o.trusteeName}`,
    `التاريخ: ${arabicDate(o.day ?? localDay())}`,
  ]);
}

/**
 * The sender is told of a payout from his money. `toShop`: the shop owner
 * took it himself — a loan from this sender, named as such.
 */
export function payoutNotice(o: {
  shop: string; recipientName: string; amount: number; currency: CurrencyCode;
  onOrder: boolean;
  /** Handed to the sender himself: `onOrder` then means «he asked for it», else a loan repaid. */
  toHimself?: boolean;
  heldAfter: number; toShop?: boolean; day?: string;
}): Messages {
  return pack([
    head('💸', o.shop),
    'إشعار صرف من عهدتك',
    `المبلغ: ${formatAmountFull(o.amount, o.currency)}`,
    o.toShop ? 'المستلم: صاحب المحل (سلفة)' : `المستلم: ${o.toHimself ? 'أنت' : o.recipientName}`,
    o.toHimself
      ? (o.onOrder ? 'بناءً على: طلبك' : 'البيان: سداد سلفة أخذها المحل من عهدتك')
      : `بناءً على: ${o.onOrder ? 'تعليماتك' : 'طلب المستلم'}`,
    `التاريخ: ${arabicDate(o.day ?? localDay())}`,
    '',
    standingLine(o.heldAfter, o.currency),
  ]);
}

/** The sender was handed back, in cash, money the shop had borrowed from his عهدة. */
export function handoverNotice(o: {
  shop: string; amount: number; currency: CurrencyCode; heldAfter: number; day?: string;
}): Messages {
  return pack([
    head('🤝', o.shop),
    'إشعار سداد سلفة',
    `سلّمناك مبلغ ${formatAmountFull(o.amount, o.currency)} ✅`,
    'البيان: سداد سلفة أخذها المحل من عهدتك',
    `التاريخ: ${arabicDate(o.day ?? localDay())}`,
    '',
    standingLine(o.heldAfter, o.currency),
  ]);
}

/** The sender is told money was added: his transfer, or rent collected for him. */
export function inNotice(o: {
  shop: string; kind: 'transfer' | 'rent'; tenantName?: string | null; amount: number; currency: CurrencyCode;
  heldAfter: number; day?: string;
}): Messages {
  const what = o.kind === 'rent' ? `إيجار${o.tenantName ? ` من ${o.tenantName}` : ''}` : 'حوالة';
  return pack([
    head('📥', o.shop),
    'إشعار إيداع في عهدتك',
    `المبلغ: ${formatAmountFull(o.amount, o.currency)}`,
    `البيان: ${what}`,
    `التاريخ: ${arabicDate(o.day ?? localDay())}`,
    '',
    standingLine(o.heldAfter, o.currency),
  ]);
}

/** Receipt for the tenant. Names no one else's money. */
export function rentReceipt(o: { shop: string; amount: number; currency: CurrencyCode; day?: string }): Messages {
  return pack([
    head('🏠', o.shop),
    'إيصال استلام إيجار',
    `استلمنا منكم مبلغ ${formatAmountFull(o.amount, o.currency)} ✅`,
    `التاريخ: ${arabicDate(o.day ?? localDay())}`,
    'شكراً لكم.',
  ]);
}
