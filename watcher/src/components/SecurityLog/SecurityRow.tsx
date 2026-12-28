import type { SecurityGroup } from '../../lib/securityLog';
import { EVENT_LABEL } from '../../lib/securityLog';
import { dateTime } from '../../lib/format';
import './securityLog.css';

// One event, or a run of the same one (×n). Every field is drawn as text: the
// number and the device name are whatever a stranger chose to send.

const when = (ms: number) => dateTime(new Date(ms).toISOString());

const SecurityRow: React.FC<{ group: SecurityGroup }> = ({ group: { last: e, count, firstAt } }) => (
  <div className={`sec-row sec-row--${e.level}`}>
    <div className="sec-row__head">
      <b>{EVENT_LABEL[e.type] ?? e.type}</b>
      {count > 1 && <span className="sec-row__count">×{count}</span>}
    </div>
    <div>
      {e.storeName ?? (e.accountId ? 'متجر بلا اسم' : 'بلا حساب')}
      {e.phone && <> · <bdi dir="ltr">{e.phone}</bdi></>}
      {e.phone && !e.verified && <span className="sec-tag">رقم مكتوب، غير مؤكَّد</span>}
    </div>
    <div className="sec-muted">
      {count > 1 && <><bdi dir="ltr">{when(firstAt)}</bdi> ← </>}<bdi dir="ltr">{when(e.at)}</bdi>
    </div>
    <div className="sec-muted sec-tech" dir="ltr">{e.method} {e.path} → {e.status}{e.ua ? ` · ${e.ua}` : ''}</div>
  </div>
);

export default SecurityRow;
