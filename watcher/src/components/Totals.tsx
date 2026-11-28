import type { CurrencyTotals } from '../lib/api';
import { currencyShort, entryLabel, num, orderedTypes } from '../lib/format';
import MoneyArrow from './MoneyArrow';

// The contact screen's balance card — the payment bar, same as the shop app's
// src/components/EntryTotals.tsx (owner's pick «card 3», 2026-11-28). Per
// currency: what is still owed (red) · a bar of how much is paid · ▲ paid,
// %, ▼ owed. Icons, few words. Keep the two in step.

export const Totals: React.FC<{ role: string; totals?: CurrencyTotals[] }> = ({ role, totals }) => {
  if (!totals) return null; // an older server: nothing to draw
  if (totals.length === 0) return <div className="pay-card__amount pay-card__amount--settled">مسدد</div>;
  const [grows, settles] = orderedTypes(role);
  const pick = (t: CurrencyTotals, type: 'debt' | 'payment') => (type === 'debt' ? t.debt : t.payment);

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
              {left === 0 ? 'مسدد' : <>{num(left)} <small>{currencyShort(t.currency)}</small></>}
            </div>
            <div className="pay-card__bar" role="img" aria-label={`${pct}%`}>
              <div className="pay-card__fill" style={{ width: `${pct}%` }} />
            </div>
            <div className="pay-card__row">
              <span className="pay-card__paid">
                <MoneyArrow grows={false} size={15} label={entryLabel(role, settles)} />{num(paid)}
              </span>
              <span className="pay-card__pct">{pct}%</span>
              <span className="pay-card__owed">
                <MoneyArrow grows size={15} label={entryLabel(role, grows)} />{num(owed)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default Totals;
