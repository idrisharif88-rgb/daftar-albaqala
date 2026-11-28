import type { CurrencyTotals } from '../lib/api';
import { currencyShort, entryLabel, num, orderedTypes } from '../lib/format';
import MoneyArrow from './MoneyArrow';

// One contact's totals per currency: ▲ what grew the debt · ▼ what settled it
// · = the net. `row` = one line per currency on a book's list; `card` = three
// boxes per currency on the contact screen.

const CURRENCY_LONG: Record<string, string> = {
  YER: 'ريال يمني', SAR: 'ريال سعودي', USD: 'دولار أمريكي', GOLD: 'ذهب (جرام)',
};

export const Totals: React.FC<{ role: string; totals?: CurrencyTotals[]; variant: 'row' | 'card' }> = ({
  role, totals, variant,
}) => {
  if (!totals || totals.length === 0) return null;
  const [grows, settles] = orderedTypes(role);
  const pick = (t: CurrencyTotals, type: 'debt' | 'payment') => (type === 'debt' ? t.debt : t.payment);

  if (variant === 'row') {
    return (
      <>
        {totals.map((t) => (
          <div key={t.currency} className="totals-row">
            <span className="money-up"><MoneyArrow up size={13} />{num(pick(t, grows))}</span>
            <span className="money-down"><MoneyArrow up={false} size={13} />{num(pick(t, settles))}</span>
            <span>{currencyShort(t.currency)}</span>
          </div>
        ))}
      </>
    );
  }

  return (
    <div className="totals">
      {totals.map((t) => {
        const net = t.debt - t.payment;
        return (
          <div key={t.currency}>
            {totals.length > 1 && <div className="totals__cur">{CURRENCY_LONG[t.currency] ?? t.currency}</div>}
            <div className="totals__grid">
              <div className="totals__box totals__box--up">
                <div className="totals__label"><MoneyArrow up size={15} />{entryLabel(role, grows)}</div>
                <div className="totals__val">{num(pick(t, grows))}</div>
              </div>
              <div className="totals__box totals__box--down">
                <div className="totals__label"><MoneyArrow up={false} size={15} />{entryLabel(role, settles)}</div>
                <div className="totals__val">{num(pick(t, settles))}</div>
              </div>
              <div className="totals__box">
                <div className="totals__label">الصافي</div>
                <div className="totals__val">{net === 0 ? 'مسدد' : `${num(net)} ${net > 0 ? 'عليه' : 'له'}`}</div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default Totals;
