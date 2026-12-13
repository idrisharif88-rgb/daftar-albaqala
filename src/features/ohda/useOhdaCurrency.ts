import { useState } from 'react';
import { isCurrencyCode, type CurrencyCode } from '../../data/currencies';

// The currency the section was last used in, per phone — senders abroad
// mostly send dollars, so a new phone starts there.
const KEY = 'daftar.ohda-currency';

function read(): CurrencyCode {
  try {
    const v = localStorage.getItem(KEY);
    return isCurrencyCode(v) ? v : 'USD';
  } catch {
    return 'USD';
  }
}

export function useOhdaCurrency(): [CurrencyCode, (c: CurrencyCode) => void] {
  const [cur, setCur] = useState<CurrencyCode>(read);
  const set = (c: CurrencyCode) => {
    setCur(c);
    try { localStorage.setItem(KEY, c); } catch { /* private mode: keep it for this visit */ }
  };
  return [cur, set];
}
