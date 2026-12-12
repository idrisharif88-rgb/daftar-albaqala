import { useCallback, useEffect, useState } from 'react';
import {
  IonContent, IonPage, IonHeader, IonToolbar, IonTitle, IonButtons, IonBackButton, IonButton, IonIcon,
  IonText, IonSpinner, IonRefresher, IonRefresherContent, useIonToast,
} from '@ionic/react';
import { trashOutline } from 'ionicons/icons';
import { ApiError, clearErrors, listErrors, type ErrorGroup } from '../lib/api';
import { useAdminCode } from '../lib/useAdminCode';
import ErrorGroupCard from '../components/ErrorLog/ErrorGroupCard';
import '../components/ErrorLog/errorLog.css';

// «سجل الأخطاء» — crashes and sync failures sent by the shop apps
// (server/src/routes/errorLog.ts), grouped by error with each device under it.
// Clearing needs the authenticator code, like every other admin change.

const DAYS = [
  { days: 1, label: 'يوم' }, { days: 7, label: '7 أيام' },
  { days: 30, label: '30 يوماً' }, { days: 90, label: '90 يوماً' },
];

const ErrorLog: React.FC = () => {
  const [days, setDays] = useState(7);
  const [groups, setGroups] = useState<ErrorGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { ask, modal } = useAdminCode();
  const [toast] = useIonToast();

  const load = useCallback(async () => {
    setError(null);
    try {
      setGroups((await listErrors(days)).groups);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذّر التحميل');
    }
  }, [days]);

  useEffect(() => { setGroups(null); void load(); }, [load]);

  const clearAll = async () => {
    const code = await ask('مسح كل الأخطاء؟ لا يُستعاد');
    if (!code) return;
    try {
      await clearErrors(code);
      setGroups([]);
      void toast({ message: 'مُسح السجل', duration: 2000, position: 'bottom' });
    } catch (err) {
      void toast({ message: err instanceof ApiError ? err.message : 'تعذّر المسح', duration: 2500, color: 'danger' });
    }
  };

  const total = groups?.reduce((n, g) => n + g.count, 0) ?? 0;
  const devices = new Set(groups?.flatMap((g) => g.devices.map((d) => d.installId)) ?? []).size;

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start"><IonBackButton defaultHref="/accounts" text="رجوع" /></IonButtons>
          <IonTitle>سجل الأخطاء</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={() => void clearAll()} disabled={!groups?.length} aria-label="امسح الكل">
              <IonIcon slot="icon-only" icon={trashOutline} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <IonRefresher slot="fixed" onIonRefresh={async (e) => { await load(); e.detail.complete(); }}>
          <IonRefresherContent />
        </IonRefresher>
        <div className="err-chips">
          {DAYS.map((d) => (
            <button
              key={d.days} type="button"
              className={`err-chip${d.days === days ? ' err-chip--on' : ''}`}
              onClick={() => setDays(d.days)}
            >
              {d.label}
            </button>
          ))}
        </div>
        {error ? (
          <IonText color="danger"><p className="ion-text-center">{error}</p></IonText>
        ) : groups === null ? (
          <div className="ion-text-center"><IonSpinner name="crescent" /></div>
        ) : groups.length === 0 ? (
          <IonText color="medium"><p className="ion-text-center">لا أخطاء في هذه المدة ✅</p></IonText>
        ) : (
          <>
            <div className="err-summary">
              {groups.length} أخطاء مختلفة · {total} مرة · {devices} أجهزة
            </div>
            {groups.map((g) => <ErrorGroupCard key={`${g.kind}\n${g.message}`} group={g} />)}
          </>
        )}
        {modal}
      </IonContent>
    </IonPage>
  );
};

export default ErrorLog;
