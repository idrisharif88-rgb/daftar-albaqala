import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  IonContent, IonPage, IonHeader, IonToolbar, IonTitle, IonButtons, IonBackButton, IonList, IonItem,
  IonLabel, IonText, IonSpinner, IonButton, IonIcon, IonNote, IonSegment, IonSegmentButton, IonListHeader,
  useIonAlert, useIonToast,
} from '@ionic/react';
import { trashOutline } from 'ionicons/icons';
import {
  ApiError, deleteOhdaEntry, getOhda, wipeOhda, type OhdaEntry, type OhdaPerson,
} from '../lib/api';
import { dateTime, money } from '../lib/format';
import { digitsOnly } from '../lib/digits';
import { useAdminCode } from '../lib/useAdminCode';

// «العُهد» of one shop (Phase 50.1), for the developer: each sender's standing,
// every move, and the tools to clear test data — one move, or the whole book.
// Every delete is a tombstone: it leaves the shop's phone on its next sync.

const KIND_AR: Record<OhdaEntry['kind'], string> = {
  transfer: 'حوالة', rent: 'إيجار', payout: 'صرف', loan: 'سلفة للمتجر', repay: 'سداد سلفة',
};
const ROLE_AR: Record<OhdaPerson['role'], string> = { trustee: 'صاحب عهدة', recipient: 'مستلم', tenant: 'مستأجر' };

interface Standing { trustee: OhdaPerson; currency: string; held: number; lent: number }

/** held = in − out; lent = loans − repays. Per sender and currency. */
function standings(people: OhdaPerson[], entries: OhdaEntry[]): Standing[] {
  const map = new Map<string, Standing>();
  for (const e of entries) {
    const trustee = people.find((p) => p.id === e.trustee_id);
    if (!trustee) continue;
    const key = `${e.trustee_id}|${e.currency}`;
    const s = map.get(key) ?? { trustee, currency: e.currency, held: 0, lent: 0 };
    if (e.kind === 'transfer' || e.kind === 'rent') s.held += e.amount;
    if (e.kind === 'payout') s.held -= e.amount;
    if (e.kind === 'loan') s.lent += e.amount;
    if (e.kind === 'repay') s.lent -= e.amount;
    map.set(key, s);
  }
  return [...map.values()].sort((a, b) => a.trustee.name.localeCompare(b.trustee.name, 'ar'));
}

const Ohda: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [presentAlert] = useIonAlert();
  const [presentToast] = useIonToast();
  const { ask, modal } = useAdminCode();
  const [data, setData] = useState<{ phone: string; people: OhdaPerson[]; entries: OhdaEntry[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'moves' | 'people'>('moves');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await getOhda(id);
      setData({ phone: r.account.phone, people: r.people, entries: r.entries });
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذّر التحميل');
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const name = useCallback((pid: string | null) => data?.people.find((p) => p.id === pid)?.name ?? '—', [data]);
  const rows = useMemo(() => (data ? standings(data.people, data.entries) : []), [data]);

  const toast = (message: string, ok = true) =>
    presentToast({ message, duration: 2200, color: ok ? 'success' : 'danger' });

  // Confirm → (350 ms, the alert must close first) → authenticator code → run.
  const guarded = (title: string, action: (code: string) => Promise<unknown>, done: string) => {
    setTimeout(() => {
      void ask(title).then(async (code) => {
        if (!code) return;
        setBusy(true);
        try {
          await action(code);
          toast(done);
          await load();
        } catch (err) {
          toast(err instanceof ApiError ? err.message : 'تعذّر التنفيذ', false);
        } finally {
          setBusy(false);
        }
      });
    }, 350);
  };

  const line = (e: OhdaEntry) => {
    const who = e.kind === 'payout' || e.kind === 'rent'
      ? `${name(e.trustee_id)} ← ${name(e.counterpart_id)}`.replace(' ← —', '')
      : name(e.trustee_id);
    return `${KIND_AR[e.kind]} · ${who}`;
  };

  const askDelete = (e: OhdaEntry) =>
    presentAlert({
      header: 'حذف الحركة',
      message: `${line(e)} — ${money(e.amount, e.currency)}\n\n` +
        (e.batch_id ? 'تُحذف السلفة كلها (كل أجزائها على أصحاب العُهد). ' : '') +
        'تختفي من هاتف صاحب المتجر عند المزامنة.',
      cssClass: 'confirm-delete',
      buttons: [
        { text: 'رجوع', role: 'cancel' },
        { text: 'حذف', role: 'destructive', handler: () => guarded('حذف الحركة', (code) => deleteOhdaEntry(id, e.id, code), 'تم حذف الحركة') },
      ],
    });

  const askWipe = () => {
    if (!data) return;
    presentAlert({
      header: 'مسح كل بيانات العُهد',
      cssClass: 'confirm-delete',
      message: `سيُمسح ${data.entries.length} حركة و${data.people.length} شخص (أصحاب العُهد والمستلمون والمستأجرون). دفتر الديون لا يتأثر.\n\n` +
        `للتأكيد، اكتب رقم الحساب:\n${data.phone}`,
      inputs: [{
        name: 'phone', type: 'tel', placeholder: 'اكتب الرقم هنا',
        attributes: { inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'رقم الحساب للتأكيد' },
      }],
      buttons: [
        { text: 'رجوع', role: 'cancel' },
        {
          text: 'مسح',
          role: 'destructive',
          handler: (v: { phone?: string }) => {
            const local = (s: string) => digitsOnly(s).replace(/^(00)?967/, '').replace(/^0+/, '');
            if (!local(String(v?.phone ?? '')) || local(String(v?.phone ?? '')) !== local(data.phone)) {
              void presentToast({ message: 'الرقم غير مطابق — لم يُمسح شيء', duration: 2500, color: 'warning' });
              return;
            }
            guarded('مسح بيانات العُهد', (code) => wipeOhda(id, data.phone, code), 'تم مسح بيانات العُهد');
          },
        },
      ],
    });
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start"><IonBackButton defaultHref="/accounts" text="رجوع" /></IonButtons>
          <IonTitle>العُهد</IonTitle>
        </IonToolbar>
        <IonToolbar>
          <IonSegment value={tab} onIonChange={(e) => setTab(e.detail.value as 'moves' | 'people')}>
            <IonSegmentButton value="moves">الحركات</IonSegmentButton>
            <IonSegmentButton value="people">الأشخاص</IonSegmentButton>
          </IonSegment>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        {error ? (
          <IonText color="danger"><p className="ion-text-center ion-padding">{error}</p></IonText>
        ) : data === null ? (
          <div className="ion-text-center ion-padding"><IonSpinner name="crescent" /></div>
        ) : data.entries.length === 0 && data.people.length === 0 ? (
          <IonText color="medium"><p className="ion-text-center ion-padding">لا توجد بيانات عُهد لهذا الحساب.</p></IonText>
        ) : (
          <>
            {tab === 'moves' && (
              <IonList>
                <IonListHeader><IonLabel>أرصدة أصحاب العُهد</IonLabel></IonListHeader>
                {rows.map((s) => (
                  <IonItem key={`${s.trustee.id}|${s.currency}`}>
                    <IonLabel>
                      <h2>{s.trustee.name}</h2>
                      {s.lent !== 0 && <p>سلفة عند المتجر: {money(s.lent, s.currency)}</p>}
                    </IonLabel>
                    <IonNote slot="end" color={s.held < 0 ? 'danger' : undefined}>
                      {s.held < 0 ? `عليه ${money(s.held, s.currency)}` : money(s.held, s.currency)}
                    </IonNote>
                  </IonItem>
                ))}
                <IonListHeader><IonLabel>الحركات ({data.entries.length})</IonLabel></IonListHeader>
                {data.entries.map((e) => (
                  <IonItem key={e.id}>
                    <IonLabel className="ion-text-wrap">
                      <h2>{line(e)}</h2>
                      <p>
                        {money(e.amount, e.currency)}
                        {e.kind === 'payout' && e.on_order !== null && ` · ${e.counterpart_id === e.trustee_id
                          ? (e.on_order ? 'طلبها بنفسه' : 'سداد سلفة')
                          : e.on_order ? 'بتعليمات المرسل' : 'بطلب المستلم'}`}
                        {' · '}<span dir="ltr">{dateTime(e.created_at)}</span>
                      </p>
                    </IonLabel>
                    <IonButton slot="end" fill="clear" color="danger" disabled={busy} aria-label="حذف" onClick={() => askDelete(e)}>
                      <IonIcon icon={trashOutline} />
                    </IonButton>
                  </IonItem>
                ))}
              </IonList>
            )}
            {tab === 'people' && (
              <IonList>
                {data.people.map((p) => (
                  <IonItem key={p.id}>
                    <IonLabel>
                      <h2>{p.name}</h2>
                      <p dir="ltr" style={{ textAlign: 'right' }}>{p.phone}</p>
                    </IonLabel>
                    <IonNote slot="end">{ROLE_AR[p.role]}</IonNote>
                  </IonItem>
                ))}
              </IonList>
            )}
            <div className="ion-padding">
              <IonButton expand="block" color="danger" disabled={busy} onClick={askWipe}>
                مسح كل بيانات العُهد
              </IonButton>
            </div>
          </>
        )}
        {modal}
      </IonContent>
    </IonPage>
  );
};

export default Ohda;
