import {
  BASE_CURRENCY, currencyDef, totalInBase, type CurrencyBalance, type Rates,
} from '../data/currencies';
import { formatMinor } from '../data/money';
import { directionLabel, orderedTypes } from '../data/roles';
import type { CurrencyTotals } from '../data/transactions';
import MoneyArrow from './MoneyArrow';

// The contact screen's balance card — owner's pick «card 3 · payment bar»
// (2026-11-28): few words, icons instead. Per currency:
//
//        15,000 ريال          ← what is still owed (red), or «مسدد»
//   ▓▓▓▓▓▓▓▓▓▓░░░░░           ← how much of it has been paid
//   ▲ 30,000   67%   ▼ 45,000
//
// "Owed" is read the role's way (`orderedTypes`): the entry that GROWS the debt
// is ▼, the one that settles it ▲ — for a صاحب متجر the growing one is stored
// as 'payment'. Paid MORE than was owed turns the figure green.

interface Props {
  role: string;
  totals: CurrencyTotals[];
  balances: CurrencyBalance[];
  rates: Rates;
}

export const EntryTotals: React.FC<Props> = ({ role, totals, balances, rates }) => {
  const [grows, settles] = orderedTypes(role);
  const pick = (t: CurrencyTotals, type: 'debt' | 'payment') => (type === 'debt' ? t.debt : t.payment);

  if (totals.length === 0) {
    return <div className="pay-card__amount pay-card__amount--settled">مسدد</div>;
  }

  const { minor: baseMinor, complete } = totalInBase(balances, rates);
  return (
    <div className="pay-card">
      {totals.map((t) => {
        const owed = pick(t, grows);
        const paid = pick(t, settles);
        const left = owed - paid;
        const pct = owed > 0 ? Math.min(100, Math.round((paid / owed) * 100)) : 100;
        const tone = left > 0 ? 'owed' : left < 0 ? 'over' : 'settled';
        return (
          <div key={t.currency} className="pay-card__cur">
            <div className={`pay-card__amount pay-card__amount--${tone}`}>
              {left === 0 ? 'مسدد' : <>{formatMinor(Math.abs(left))} <small>{currencyDef(t.currency).shortAr}</small></>}
            </div>
            <div className="pay-card__bar" role="img" aria-label={`${pct}%`}>
              <div className="pay-card__fill" style={{ width: `${pct}%` }} />
            </div>
            <div className="pay-card__row">
              <span className="pay-card__paid">
                <MoneyArrow grows={false} size={15} label={directionLabel(role, settles)} />{formatMinor(paid)}
              </span>
              <span className="pay-card__pct">{pct}%</span>
              <span className="pay-card__owed">
                <MoneyArrow grows size={15} label={directionLabel(role, grows)} />{formatMinor(owed)}
              </span>
            </div>
          </div>
        );
      })}
      {/* Several currencies: one small combined figure at today's rates. */}
      {totals.length > 1 && baseMinor !== 0 && (
        <div className="pay-card__base">
          ≈ {formatMinor(Math.abs(baseMinor))} {currencyDef(BASE_CURRENCY).shortAr}{complete ? '' : ' *'}
        </div>
      )}
    </div>
  );
};

export default EntryTotals;
