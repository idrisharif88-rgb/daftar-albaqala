// The direction of one entry as an arrow, the way banking apps draw it: up
// (red) when what the contact owes GROWS, down (green) when it shrinks. It
// follows the money, not the stored type — for a صاحب متجر a «تسديد» can be the
// entry that grows the debt (roles.ts `growsType`), and it still points up.
//
// Inline SVG, not an ionicon: long shaft, round caps, colour from the text.

interface Props {
  up: boolean;
  size?: number;
  /** A soft tinted circle around it — the history rows use it. */
  circle?: boolean;
  label?: string;
}

export const MoneyArrow: React.FC<Props> = ({ up, size = 16, circle, label }) => {
  const svg = (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path d={up ? 'M12 21V3.5M5 10.5l7-7 7 7' : 'M12 3v17.5M5 13.5l7 7 7-7'} />
    </svg>
  );
  if (!circle) return <span className={`money-arrow money-arrow--${up ? 'up' : 'down'}`}>{svg}</span>;
  return <span className={`money-arrow money-arrow--circle money-arrow--${up ? 'up' : 'down'}`}>{svg}</span>;
};

export default MoneyArrow;
