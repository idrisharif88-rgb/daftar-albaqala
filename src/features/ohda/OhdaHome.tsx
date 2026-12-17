import { useCallback, useEffect, useState } from 'react';
import {
  IonButton, IonButtons, IonContent, IonFab, IonFabButton, IonFooter, IonHeader, IonIcon, IonInput, IonItem,
  IonList, IonModal, IonNote, IonPage, IonSegment, IonSegmentButton, IonTitle, IonToolbar,
  useIonRouter, useIonToast, useIonViewWillEnter,
} from '@ionic/react';
import { add } from 'ionicons/icons';
import AmountInput from '../../components/AmountInput';
import SectionBar from '../pos/SectionBar';
import { CURRENCIES, formatAmount, type CurrencyCode } from '../../data/currencies';
import { toMinor } from '../../data/money';
import { onSyncComplete, runSync } from '../../data/sync';
import type { Customer } from '../../data/customers';
import { poolView, trusteeView, type PoolView } from './math';
import {
  NOTE_MAX, borrow, listPeople, previewSplit, repay, trusteeFunds, usedCurrencies, type OhdaRole,
} from './ohda';
import PersonSheet from './PersonSheet';
import { useOhdaCurrency } from './useOhdaCurrency';

// «العُهد» — the section's first page (Phase 50): the pool in one currency
// (cash held for others, loans the shop took, what senders below 0 owe), the
// shop's own loan / repayment, and three lists: senders, receivers, tenants.

type Tab = OhdaRole;
type Funds = Awaited<ReturnType<typeof trusteeFunds>>;
const TAB_LABEL: Record<Tab, string> = { trustee: 'أصحاب العُهد', recipient: 'المستلمون', tenant: 'المستأجرون' };

const OhdaHome: React.FC = () => {
  const router = useIonRouter();
  const [presentToast] = useIonToast();
  const [tab, setTab] = useState<Tab>('trustee');
  const [currency, setCurrency] = useOhdaCurrency();
  const [currencies, setCurrencies] = useState<CurrencyCode[]>([]);
  const [funds, setFunds] = useState<Funds>([]);
  const [pool, setPool] = useState<PoolView | null>(null);
  const [people, setPeople] = useState<Customer[]>([]);
  const [adding, setAdding] = useState<OhdaRole | null>(null);

  const load = useCallback(async () => {
    const [f, used] = await Promise.all([trusteeFunds(currency), usedCurrencies()]);
    setFunds(f);
    setPool(poolView(f));
    setCurrencies(used.includes(currency) ? used : [...used, currency]);
    setPeople(tab === 'trustee' ? [] : await listPeople(tab));
  }, [currency, tab]);

  useIonViewWillEnter(() => { void load(); });
  useEffect(() => { void load(); }, [load]);
  useEffect(() => onSyncComplete(() => { void load(); }), [load]);

  // «أخذت سلفة» / «سداد السلفة»: amount → preview of the split → confirm.
  const [loanKind, setLoanKind] = useState<'loan' | 'repay' | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<{ id: string; name: string; amount: number }[]>([]);
  const [loanErr, setLoanErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const minor = amount.trim() ? toMinor(Number(amount)) : 0;

  useEffect(() => {
    if (!loanKind || !(minor > 0)) { setPreview([]); setLoanErr(null); return; }
    previewSplit(loanKind, minor, currency)
      .then((p) => { setPreview(p); setLoanErr(null); })
      .catch(() => { setPreview([]); setLoanErr(loanKind === 'repay' ? 'المبلغ أكبر من السلفة' : 'لا يوجد أصحاب عهدة'); });
  }, [loanKind, minor, currency]);

  const openLoan = (kind: 'loan' | 'repay') => { setAmount(''); setNote(''); setLoanKind(kind); };

  const saveLoan = async () => {
    if (!loanKind || busy || !(minor > 0) || loanErr) return;
    setBusy(true);
    try {
      await (loanKind === 'loan' ? borrow(minor, currency, note) : repay(minor, currency, note));
      setLoanKind(null);
      void runSync();
      void presentToast({ message: loanKind === 'loan' ? 'تم تسجيل السلفة ✓' : 'تم تسجيل السداد ✓', duration: 1600, color: 'success' });
      await load();
    } catch (err) {
      setLoanErr(err instanceof Error ? err.message : 'تعذّر الحفظ');
    } finally {
      setBusy(false);
    }
  };

  const fmt = (m: number) => formatAmount(m, currency);

  return (
    <IonPage className="club ohda">
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start"><IonButton routerLink="/settings">الإعدادات</IonButton></IonButtons>
          <IonTitle>العُهد</IonTitle>
          <IonButtons slot="end"><IonButton routerLink="/ohda/report">تقرير</IonButton></IonButtons>
        </IonToolbar>
        <IonToolbar>
          <IonSegment value={tab} onIonChange={(e) => setTab((e.detail.value as Tab) ?? 'trustee')}>
            {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
              <IonSegmentButton key={t} value={t}>{TAB_LABEL[t]}</IonSegmentButton>
            ))}
          </IonSegment>
        </IonToolbar>
      </IonHeader>

      <IonContent>
        {tab === 'trustee' && pool && (
          <>
            {currencies.length > 1 && (
              <IonSegment className="ohda-cur" value={currency} onIonChange={(e) => setCurrency(e.detail.value as CurrencyCode)}>
                {currencies.map((c) => <IonSegmentButton key={c} value={c}>{CURRENCIES.find((d) => d.code === c)?.shortAr}</IonSegmentButton>)}
              </IonSegment>
            )}
            <div className="ohda-pool">
              {/* Borrowed past the whole pool: say it plainly — «عليّ لهم», never a minus sign. */}
              <span>{pool.cash < 0 ? 'عليّ لأصحاب العُهد فوق عُهدهم' : 'المفروض في الدرج الآن'}</span>
              <b className={pool.cash < 0 ? 'ohda-red' : ''}>{fmt(Math.abs(pool.cash))}</b>
            </div>
            <div className="club-kpis">
              <div className="club-kpi"><b>{fmt(pool.held)}</b><span>مجموع العُهد</span></div>
              <div className="club-kpi"><b>{fmt(pool.lent)}</b><span>سلف عليك</span></div>
              <div className="club-kpi"><b className={pool.owedToShop ? 'ohda-red' : ''}>{fmt(pool.owedToShop)}</b><span>عليهم لك</span></div>
            </div>
            <div className="club-acts ohda-acts">
              <IonButton className="club-btn-out" fill="outline" disabled={funds.length === 0}
                onClick={() => openLoan('loan')}>أخذت سلفة</IonButton>
              <IonButton className="club-btn-out" fill="outline" disabled={!pool.lent}
                onClick={() => openLoan('repay')}>سداد السلفة</IonButton>
            </div>
          </>
        )}

        <IonList className="club-list club-list--top" lines="none">
          {tab === 'trustee' && funds.length === 0 && (
            <p className="club-empty">لا يوجد أصحاب عهدة بعد. أضف أول واحد بالزر ➕</p>
          )}
          {tab === 'trustee' && funds.map((f) => {
            const v = trusteeView(f);
            return (
              <IonItem key={f.id} className="club-row" button detail={false} onClick={() => router.push(`/ohda/trustee/${f.id}`)}>
                <div className="club-av" aria-hidden="true">{f.name.trim().charAt(0)}</div>
                <div className="club-row__tx">
                  <b>{f.name}</b>
                  {v.shopOwesExtra
                    ? <span className="ohda-red">{`عليّ له ${fmt(v.shopOwesExtra)} فوق عهدته`}</span>
                    : v.lent ? <span>{`منها سلفة عندك ${fmt(v.lent)}`}</span> : <span dir="ltr">{f.phone}</span>}
                </div>
                <div className="ohda-amt">
                  {v.owesShop
                    ? <><b className="ohda-red">{fmt(v.owesShop)}</b><span>عليه لي</span></>
                    : <><b>{fmt(v.held)}</b><span>{v.held ? 'المتبقي' : 'انتهت'}</span></>}
                </div>
              </IonItem>
            );
          })}
          {tab !== 'trustee' && people.length === 0 && (
            <p className="club-empty">لا يوجد {tab === 'recipient' ? 'مستلمون' : 'مستأجرون'} بعد.</p>
          )}
          {tab !== 'trustee' && people.map((p) => (
            <IonItem key={p.id} className="club-row" button detail={false} onClick={() => router.push(`/ohda/person/${p.id}`)}>
              <div className="club-av" aria-hidden="true">{p.name.trim().charAt(0)}</div>
              <div className="club-row__tx"><b>{p.name}</b><span dir="ltr">{p.phone}</span></div>
            </IonItem>
          ))}
        </IonList>

        <IonFab slot="fixed" vertical="bottom" horizontal="start">
          <IonFabButton className="club-fab" aria-label="إضافة" onClick={() => setAdding(tab)}>
            <IonIcon icon={add} />
          </IonFabButton>
        </IonFab>

        <PersonSheet role={adding} onClose={() => setAdding(null)}
          onSaved={(id) => { setAdding(null); if (tab === 'trustee') router.push(`/ohda/trustee/${id}`); else void load(); }} />

        <IonModal isOpen={loanKind !== null} onDidDismiss={() => setLoanKind(null)} className="club-sheet">
          <IonHeader>
            <IonToolbar>
              <IonTitle>{loanKind === 'repay' ? 'سداد السلفة' : 'أخذت سلفة من العُهد'}</IonTitle>
              <IonButtons slot="end"><IonButton onClick={() => setLoanKind(null)}>إلغاء</IonButton></IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent className="ion-padding">
            <AmountInput label={`المبلغ (${CURRENCIES.find((d) => d.code === currency)?.shortAr})`}
              value={amount} onChange={setAmount} currency={currency} />
            <IonItem>
              <IonInput label="ملاحظة (اختياري)" labelPlacement="stacked" maxlength={NOTE_MAX} value={note}
                onIonInput={(e) => setNote(e.detail.value ?? '')} />
            </IonItem>
            <IonNote color="medium" className="ohda-hint">
              {loanKind === 'repay'
                ? 'يعود المبلغ لأصحاب العُهد بنسبة ما أخذته من كل واحد.'
                : 'يُقسم على أصحاب العُهد بنسبة ما بقي لكل واحد. من رصيده صفر لا يُؤخذ منه. السلفة لا تُنقص عهدة أحد: المال ما زال له، وأنت مدين به.'}
            </IonNote>
            {preview.length > 0 && (
              <div className="club-hist">
                {preview.map((p) => (
                  <div key={p.id} className="club-h"><b>{p.name}</b><span>{fmt(p.amount)}</span></div>
                ))}
              </div>
            )}
            {loanErr && <IonNote color="danger" className="club-err">{loanErr}</IonNote>}
            <IonButton expand="block" className="club-btn ion-margin-top" disabled={busy || !(minor > 0) || !!loanErr} onClick={saveLoan}>
              حفظ
            </IonButton>
          </IonContent>
        </IonModal>
      </IonContent>
      <IonFooter><SectionBar /></IonFooter>
    </IonPage>
  );
};

export default OhdaHome;
