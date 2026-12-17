import { describe, expect, it } from 'vitest';
import { inNotice, payoutNotice, payoutReceipt, rentReceipt, standingLine } from './messages';

const day = '2026-12-13';

describe('ohda messages', () => {
  it('receiver proof names the amount and whose عهدة', () => {
    const m = payoutReceipt({ shop: 'متجر النور', trusteeName: 'صالح عمر', amount: 100000, currency: 'USD', day });
    expect(m.whatsapp).toBe('🧾 متجر النور\nإيصال استلام\nاستلمتَ مبلغ 1,000 دولار أمريكي ✅\nمن عهدة: صالح عمر\nالتاريخ: 13 ديسمبر 2026');
    expect(m.sms).toBe('متجر النور\nإيصال استلام\nاستلمتَ مبلغ 1,000 دولار أمريكي\nمن عهدة: صالح عمر\nالتاريخ: 13 ديسمبر 2026');
  });

  it('sender notice says who, why and what is left', () => {
    const m = payoutNotice({
      shop: 'متجر النور', recipientName: 'محمد عبدي', amount: 50000, currency: 'USD', onOrder: false,
      heldAfter: 150000, day,
    });
    expect(m.whatsapp).toContain('المستلم: محمد عبدي');
    expect(m.whatsapp).toContain('بناءً على: طلب المستلم');
    expect(m.whatsapp).toContain('الرصيد المتبقي في عهدتك: 1,500 دولار أمريكي');
  });

  it('the shop owner taking it himself reads as a loan', () => {
    const m = payoutNotice({
      shop: 'س', recipientName: 'أنا', amount: 10000, currency: 'USD', onOrder: true, heldAfter: 0, toShop: true, day,
    });
    expect(m.whatsapp).toContain('المستلم: صاحب المحل (سلفة)');
    expect(m.whatsapp).not.toContain('أنا');
  });

  it('money handed to the sender himself: he asked for it, or a loan is repaid', () => {
    const base = { shop: 'س', recipientName: 'قايد', amount: 10000, currency: 'USD', heldAfter: 0, toHimself: true, day } as const;
    const asked = payoutNotice({ ...base, onOrder: true }).whatsapp;
    expect(asked).toContain('المستلم: أنت');
    expect(asked).toContain('بناءً على: طلبك');
    const repaid = payoutNotice({ ...base, onOrder: false }).whatsapp;
    expect(repaid).toContain('البيان: سداد سلفة');
    expect(repaid).not.toContain('طلب');
  });

  it('below 0: he owes the shop and commits to repay', () => {
    expect(standingLine(-45000, 'USD')).toBe('عليك لنا: 450 دولار أمريكي (ملتزم بالسداد)');
    expect(standingLine(0, 'USD')).toBe('الرصيد: انتهت عهدتك ✅');
  });

  it('rent: the sender sees the tenant; the tenant sees only his own payment', () => {
    const toSender = inNotice({ shop: 'س', kind: 'rent', tenantName: 'أحمد', amount: 30000, currency: 'USD', heldAfter: 30000, day });
    expect(toSender.whatsapp).toContain('البيان: إيجار من أحمد');
    const toTenant = rentReceipt({ shop: 'س', amount: 30000, currency: 'USD', day });
    expect(toTenant.whatsapp).not.toContain('عهدة');
  });
});
