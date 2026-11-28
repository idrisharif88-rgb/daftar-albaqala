// The direction of one entry as an arrow, banking-app style: up (red) when what
// the contact owes GROWS, down (green) when it shrinks. Follows the money, not
// the stored type (lib/format.ts `growsDebt`). Same drawing as the shop app's
// src/components/MoneyArrow.tsx — keep the two in step.

interface Props {
  up: boolean;
  size?: number;
  /** A soft tinted circle around it — the entry rows use it. */
  circle?: boolean;
  label?: string;
}

export const MoneyArrow: React.FC<Props> = ({ up, size = 16, circle, label }) => (
  <span className={`money-arrow${circle ? ' money-arrow--circle' : ''} money-arrow--${up ? 'up' : 'down'}`}>
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path d={up ? 'M12 21V3.5M5 10.5l7-7 7 7' : 'M12 3v17.5M5 13.5l7 7 7-7'} />
    </svg>
  </span>
);

export default MoneyArrow;
