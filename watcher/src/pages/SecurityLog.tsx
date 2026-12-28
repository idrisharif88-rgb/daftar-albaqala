import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  IonContent, IonPage, IonHeader, IonToolbar, IonTitle, IonButtons, IonBackButton, IonButton,
  IonText, IonSpinner, IonRefresher, IonRefresherContent,
} from '@ionic/react';
import { ApiError } from '../lib/api';
import { groupRuns, listSecurity, type SecurityEntry, type SecurityLevel } from '../lib/securityLog';
import SecurityRow from '../components/SecurityLog/SecurityRow';
import '../components/SecurityLog/securityLog.css';

// «سجل الأمان» — refused requests and sensitive actions on the server. Read
// only: there is no «clear» on purpose, lines leave after 90 days.

const DAYS = [
  { days: 1, label: 'يوم' }, { days: 7, label: '7 أيام' },
  { days: 30, label: '30 يوماً' }, { days: 90, label: '90 يوماً' },
];
const LEVELS: Array<{ level: SecurityLevel; label: string }> = [
  { level: 'alert', label: 'تنبيهات' }, { level: 'warn', label: 'مرفوض' }, { level: 'info', label: 'عادي' },
];
const PAGE = 100;

const SecurityLog: React.FC = () => {
  const [days, setDays] = useState(7);
  const [level, setLevel] = useState<SecurityLevel | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [data, setData] = useState<{ total: number; entries: SecurityEntry[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await listSecurity(days));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذّر التحميل');
    }
  }, [days]);
  useEffect(() => { setData(null); setShown(PAGE); void load(); }, [load]);

  const count = (l: SecurityLevel) => data?.entries.filter((e) => e.level === l).length ?? 0;
  const groups = useMemo(
    () => groupRuns((data?.entries ?? []).filter((e) => !level || e.level === level)),
    [data, level],
  );

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start"><IonBackButton defaultHref="/accounts" text="رجوع" /></IonButtons>
          <IonTitle>سجل الأمان</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <IonRefresher slot="fixed" onIonRefresh={async (e) => { await load(); e.detail.complete(); }}>
          <IonRefresherContent />
        </IonRefresher>
        <div className="sec-chips">
          {DAYS.map((d) => (
            <button
              key={d.days} type="button" aria-pressed={d.days === days}
              className={`sec-chip${d.days === days ? ' sec-chip--on' : ''}`}
              onClick={() => setDays(d.days)}
            >
              {d.label}
            </button>
          ))}
        </div>
        <div className="sec-chips">
          {LEVELS.map((l) => (
            <button
              key={l.level} type="button" aria-pressed={level === l.level}
              className={`sec-chip${level === l.level ? ' sec-chip--on' : ''}`}
              onClick={() => { setLevel(level === l.level ? null : l.level); setShown(PAGE); }}
            >
              {l.label} {count(l.level)}
            </button>
          ))}
        </div>
        {error ? (
          <IonText color="danger"><p className="ion-text-center">{error}</p></IonText>
        ) : data === null ? (
          <div className="ion-text-center"><IonSpinner name="crescent" /></div>
        ) : groups.length === 0 ? (
          <IonText color="medium"><p className="ion-text-center">لا شيء في هذه المدة ✅</p></IonText>
        ) : (
          <>
            {groups.slice(0, shown).map((g) => <SecurityRow key={g.key} group={g} />)}
            {groups.length > shown && (
              <IonButton expand="block" fill="outline" onClick={() => setShown((n) => n + PAGE)}>
                اعرض المزيد ({groups.length - shown})
              </IonButton>
            )}
            {data.total > data.entries.length && (
              <p className="sec-muted">يظهر أحدث {data.entries.length} من {data.total}.</p>
            )}
          </>
        )}
      </IonContent>
    </IonPage>
  );
};

export default SecurityLog;
