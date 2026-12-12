import { useState } from 'react';
import type { ErrorGroup } from '../../lib/api';
import { dateTime } from '../../lib/format';
import './errorLog.css';

// One error (same kind + message) and every device that hit it. All fields are
// rendered as text: a report is untrusted input from anyone.

const KIND_LABEL: Record<string, string> = { crash: 'انهيار', sync: 'مزامنة', promise: 'وعد' };
const APP_LABEL: Record<string, string> = { grocery: 'البقالة', contractor: 'المقاول' };

const when = (ms: number) => dateTime(new Date(ms).toISOString());

const ErrorGroupCard: React.FC<{ group: ErrorGroup }> = ({ group }) => {
  const [open, setOpen] = useState(false);
  const kind = KIND_LABEL[group.kind] ? group.kind : 'other';
  return (
    <div className="err-group">
      <div className="err-group__head">
        <span className={`err-kind err-kind--${kind}`}>{KIND_LABEL[group.kind] ?? group.kind}</span>
        <span className="err-muted">آخر مرة: <span dir="ltr">{when(group.lastAt)}</span></span>
        <span className="err-count">×{group.count}</span>
      </div>
      <div className="err-msg" dir="ltr">{group.message}</div>
      {group.devices.map((d) => (
        <div key={d.installId} className="err-device">
          <div>
            <b>{d.device || d.platform || 'جهاز'}</b>
            <br />
            <span className="err-muted">
              {d.storeName ?? 'بلا حساب'} · {APP_LABEL[d.app] ?? d.app} · {d.version} · #{d.installId.slice(0, 6)}
            </span>
          </div>
          <i>×{d.count}</i>
        </div>
      ))}
      {group.stack && (
        <>
          <button type="button" className="err-more" onClick={() => setOpen((o) => !o)}>
            التفاصيل التقنية {open ? '▴' : '▾'}
          </button>
          {open && <pre className="err-stack">{group.stack}</pre>}
        </>
      )}
    </div>
  );
};

export default ErrorGroupCard;
