// The digits of a typed amount, cut into the parts the eye counts in:
// hundreds, thousands, hundred-thousands. A million and above, and the
// fraction, carry no colour of their own (the owner's choice: three colours).

export type DigitPlace = 'hundreds' | 'thousands' | 'hundred-thousands' | 'plain';
export interface DigitRun { text: string; place: DigitPlace }

/** `i` counts from the right, 0 = units. */
function placeOf(i: number): DigitPlace {
  if (i < 3) return 'hundreds';
  if (i < 5) return 'thousands';
  return i === 5 ? 'hundred-thousands' : 'plain';
}

/** «1567891.5» → 1, | 5 | 67 | , | 891 | .5 — with the thousands commas in. */
export function amountDigits(value: string): DigitRun[] {
  const [rawWhole, fraction] = value.split('.');
  const whole = rawWhole.replace(/^0+(?=\d)/, '');
  const runs: DigitRun[] = [];
  const push = (text: string, place: DigitPlace) => {
    const last = runs.at(-1);
    if (last?.place === place) last.text += text;
    else runs.push({ text, place });
  };
  [...whole].forEach((digit, n) => {
    const i = whole.length - 1 - n;
    push(digit, placeOf(i));
    if (i > 0 && i % 3 === 0) push(',', 'plain');
  });
  if (fraction) push(`.${fraction}`, 'plain');
  return runs;
}
