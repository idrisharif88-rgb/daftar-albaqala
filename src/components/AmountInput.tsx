import { IonInput, IonItem } from '@ionic/react';
import type { CurrencyCode } from '../data/currencies';
import { toMinor } from '../data/money';
import { amountDigits } from '../lib/amountDigits';
import { numericInput } from '../lib/digits';
import { amountInWords } from '../lib/tafqeet';

// A money field that reads the amount back while it is typed: the digits
// grouped and coloured by place, and the same amount in words. An extra zero
// is the commonest mistake in a ledger, and it shows here before «حفظ».

interface Props {
  label?: string;
  /** As typed: Latin digits with at most one point. */
  value: string;
  onChange: (value: string) => void;
  currency: CurrencyCode;
}

/** The server's DECIMAL(12,2): ten digits, the point and two more. */
const MAX_LENGTH = 13;

const AmountInput: React.FC<Props> = ({ label = 'المبلغ', value, onChange, currency }) => {
  const minor = value ? toMinor(Number(value)) : 0;
  return (
    <>
      <IonItem>
        <IonInput label={label} labelPlacement="stacked" inputmode="decimal" maxlength={MAX_LENGTH} value={value}
          onIonInput={(e) => onChange(numericInput(e.detail.value ?? ''))} />
      </IonItem>
      {minor > 0 && (
        <div className="amount-echo">
          <div className="amount-echo__digits" dir="ltr" aria-hidden="true">
            {amountDigits(value).map((r, i) => <span key={i} className={`amount-${r.place}`}>{r.text}</span>)}
          </div>
          <div aria-live="polite">{amountInWords(minor, currency)}</div>
        </div>
      )}
    </>
  );
};

export default AmountInput;
