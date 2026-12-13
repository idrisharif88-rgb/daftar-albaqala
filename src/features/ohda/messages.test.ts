import { describe, expect, it } from 'vitest';
import { inNotice, payoutNotice, payoutReceipt, rentReceipt, standingLine } from './messages';

const day = '2026-12-13';

describe('ohda messages', () => {
  it('receiver proof names the amount and whose عهدة', () => {
    const m = payoutReceipt({ shop: 'متجر النور', trusteeName: 'صالح عمر', amount: 100000, currency: 'USD', day });
    expect(m.whatsapp).toBe('🧾 متجر النور\nاستلمت 1,000 دولار أمريكي ✅\nمن عهدة: صالح عمر\nالتاريخ: 13 ديسمبر 2026');
    expect(m.sms).toBe('متجر النور\nاستلمت 1,000 دولار أمريكي\nمن عهدة: صالح عمر\nالتاريخ: 13 ديسمبر 2026');
  });

  it('sender notice says who, why and what is left', () => {
    const m = payoutNotice({
      shop: 'متجر النور', recipientName: 'محمد عبدي', amount: 50000, currency: 'USD', onOrder: false,
      heldAfter: 150000, day,
    });
    expect(m.whatsapp).toContain('إلى: محمد عبدي (بطلب المستلم)');
    expect(m.whatsapp).toContain('المتبقي من عهدتك: 1,500 دولار أمريكي');
  });

  it('below 0: he owes the shop and commits to repay', () => {
    expect(standingLine(-45000, 'USD')).toBe('عليك لنا: 450 دولار أمريكي (ملتزم بالسداد)');
    expect(standingLine(0, 'USD')).toBe('انتهت عهدتك ✅');
  });

  it('rent: the sender sees the tenant; the tenant sees only his own payment', () => {
    const toSender = inNotice({ shop: 'س', kind: 'rent', tenantName: 'أحمد', amount: 30000, currency: 'USD', heldAfter: 30000, day });
    expect(toSender.whatsapp).toContain('(إيجار من أحمد)');
    const toTenant = rentReceipt({ shop: 'س', amount: 30000, currency: 'USD', day });
    expect(toTenant.whatsapp).not.toContain('عهدة');
  });
});
