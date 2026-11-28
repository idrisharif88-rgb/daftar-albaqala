import { currencyDef } from '../data/currencies';
import { formatMinor } from '../data/money';
import { directionLabel, orderedTypes, ownerBalanceLabel } from '../data/roles';
import type { CurrencyTotals } from '../data/transactions';
import MoneyArrow from './MoneyArrow';

// One contact's totals, per currency: ▲ what grew the debt · ▼ what settled it
// · = the net (the balance). Arrows follow the money (MoneyArrow.tsx), and the
// two labels are the role's own words («دين» / «تسديد», «أخذت» / «أعطيت»…).
//
//   - `row`  : one compact line per currency, under a contact's name in the list.
//   - `card` : three boxes per currency, in the detail screen's balance card.

interface Props {
  role: string;
  totals: CurrencyTotals[];
  variant: 'row' | 'card';
}

export const EntryTotals: React.FC<Props> = ({ role, totals, variant }) => {
  if (totals.length === 0) return null;
  const [grows, settles] = orderedTypes(role);
  const pick = (t: CurrencyTotals, type: 'debt' | 'payment') => (type === 'debt' ? t.debt : t.payment);

  if (variant === 'row') {
    return (
      <div className="entry-totals-row">
        {totals.map((t) => (
          <div key={t.currency} className="entry-totals-row__line">
            <span className="money-up"><MoneyArrow up size={13} />{formatMinor(pick(t, grows))}</span>
            <span className="money-down"><MoneyArrow up={false} size={13} />{formatMinor(pick(t, settles))}</span>
            <span className="entry-totals-row__cur">{currencyDef(t.currency).shortAr}</span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="entry-totals">
      {totals.map((t) => {
        const net = t.debt - t.payment;
        return (
          <div key={t.currency} className="entry-totals__cur">
            {totals.length > 1 && <div className="entry-totals__curname">{currencyDef(t.currency).longAr}</div>}
            <div className="entry-totals__grid">
              <div className="entry-totals__box entry-totals__box--up">
                <div className="entry-totals__label"><MoneyArrow up size={15} />{directionLabel(role, grows)}</div>
                <div className="entry-totals__val">{formatMinor(pick(t, grows))}</div>
              </div>
              <div className="entry-totals__box entry-totals__box--down">
                <div className="entry-totals__label"><MoneyArrow up={false} size={15} />{directionLabel(role, settles)}</div>
                <div className="entry-totals__val">{formatMinor(pick(t, settles))}</div>
              </div>
              <div className="entry-totals__box">
                <div className="entry-totals__label">الصافي</div>
                <div className="entry-totals__val">
                  {net === 0 ? 'مسدد' : <>{formatMinor(Math.abs(net))} <small>{ownerBalanceLabel(net)}</small></>}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default EntryTotals;
