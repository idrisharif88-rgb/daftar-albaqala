// The direction of one entry as a rounded triangle (stock-app style, owner's
// pick «D», 2026-11-28): ▼ red when what the contact owes GROWS (a debt),
// ▲ green when it shrinks (a payment). It follows the money, not the stored
// type — for a صاحب متجر the debt-growing entry is stored as 'payment' and
// still points ▼. The entry rows show it alone; the direction buttons add a short word (owner, «C»).
// Same drawing in src/components and watcher/src/components — keep in step.

interface Props {
  /** True = the entry grows what is owed (▼ red). */
  grows: boolean;
  size?: number;
  /** A soft tinted circle around it — the entry rows use it. */
  circle?: boolean;
  label?: string;
}

export const MoneyArrow: React.FC<Props> = ({ grows, size = 16, circle, label }) => (
  <span className={`money-arrow${circle ? ' money-arrow--circle' : ''} money-arrow--${grows ? 'grows' : 'settles'}`}>
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="currentColor" stroke="currentColor"
      strokeWidth={3} strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path d={grows ? 'M12 18L5.5 8h13z' : 'M12 6l6.5 10h-13z'} />
    </svg>
  </span>
);

export default MoneyArrow;
