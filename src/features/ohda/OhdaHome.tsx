import { useCallback, useEffect, useState } from 'react';
import {
  IonButton, IonButtons, IonContent, IonFab, IonFabButton, IonFooter, IonHeader, IonIcon, IonInput, IonItem,
  IonList, IonModal, IonNote, IonPage, IonSegment, IonSegmentButton, IonSelect, IonSelectOption, IonTitle, IonToolbar,
  useIonRouter, useIonToast, useIonViewWillEnter,
} from '@ionic/react';
import { add } from 'ionicons/icons';
import AmountInput from '../../components/AmountInput';
import SectionBar from '../pos/SectionBar';
import { CURRENCIES, formatAmount, type CurrencyCode } from '../../data/currencies';
import { toMinor } from '../../data/money';
import { getSettings, messageSender } from '../../data/settings';
import { useContactNotifier } from '../../lib/useContactNotifier';
import { onSyncComplete, runSync } from '../../data/sync';
import type { Customer } from '../../data/customers';
import { handedOver, poolView, trusteeView, type PoolView } from './math';
import {
  NOTE_MAX, borrow, listPeople, previewSplit, repay, repayTo, trusteeFunds, usedCurrencies, type OhdaRole,
} from './ohda';
import { handoverNotice } from './messages';
import PersonSheet from './PersonSheet';
import { getOhdaPrefs } from './prefs';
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
  const notifyContact = useContactNotifier();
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

  // Where a repayment went. No default: «back in the drawer» and «into his hand»
  // leave different books, and a wrong guess is cash the drawer never had.
  const [repayWay, setRepayWay] = useState<'drawer' | 'handed' | null>(null);
  const [handedId, setHandedId] = useState('');
  const lenders = funds.filter((f) => f.lent > 0);
  const handed = loanKind === 'repay' && repayWay === 'handed';
  const handedTo = handed ? lenders.find((f) => f.id === handedId) ?? null : null;
  const overHanded = !!handedTo && minor > handedTo.lent;
  const ready = minor > 0 && !loanErr && !overHanded
    && (loanKind === 'loan' || repayWay === 'drawer' || handedTo !== null);

  useEffect(() => {
    if (!loanKind || !(minor > 0) || handed) { setPreview([]); setLoanErr(null); return; }
    previewSplit(loanKind, minor, currency)
      .then((p) => { setPreview(p); setLoanErr(null); })
      .catch(() => { setPreview([]); setLoanErr(loanKind === 'repay' ? 'المبلغ أكبر من السلفة' : 'لا يوجد أصحاب عهدة'); });
  }, [loanKind, minor, currency, handed]);

  const openLoan = (kind: 'loan' | 'repay') => {
    setAmount(''); setNote(''); setRepayWay(null);
    setHandedId(lenders.length === 1 ? lenders[0].id : '');
    setLoanKind(kind);
  };

  /** Repaid into the sender's hand; he is told, and no notice = no entry. */
  const saveHandover = async (to: Funds[number]): Promise<boolean> => {
    const commit = () => repayTo({ trusteeId: to.id, amount: minor, currency, note });
    const [settings, prefs] = await Promise.all([getSettings(), getOhdaPrefs()]);
    if (!prefs.notify) { await commit(); return true; }
    const notice = handoverNotice({
      shop: messageSender(settings), amount: minor, currency, heldAfter: to.held - handedOver(minor, to),
    });
    return notifyContact({
      customerId: to.id, type: 'debt', amount: minor, currency, note: '', commit,
      compose: () => notice, header: `إشعار إلى ${to.name} (صاحب العهدة)`,
    });
  };

  const saveLoan = async () => {
    if (!loanKind || busy || !ready) return;
    setBusy(true);
    try {
      if (handedTo) {
        if (!(await saveHandover(handedTo))) return; // the notice was cancelled — nothing recorded
      } else {
        await (loanKind === 'loan' ? borrow(minor, currency, note) : repay(minor, currency, note));
      }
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
              <span>المفروض في الدرج الآن</span>
              <b>{fmt(pool.cash)}</b>
              {/* Nothing left, and why — in words, never a minus sign. */}
              {pool.pocket > 0 && <span>{`دفعت من جيبك ${fmt(pool.pocket)} عمّن عليهم لك`}</span>}
              {pool.overLent > 0 && <span className="ohda-red">{`عليّ لأصحاب العُهد ${fmt(pool.overLent)} فوق عُهدهم`}</span>}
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
            {loanKind === 'repay' && (
              <>
                <p className="ohda-ask">أين ذهب المال؟</p>
                <div className="club-two">
                  <IonButton className={repayWay === 'drawer' ? 'club-btn' : 'club-btn-out'} fill={repayWay === 'drawer' ? 'solid' : 'outline'}
                    onClick={() => setRepayWay('drawer')}>رجع إلى الدرج</IonButton>
                  <IonButton className={repayWay === 'handed' ? 'club-btn' : 'club-btn-out'} fill={repayWay === 'handed' ? 'solid' : 'outline'}
                    onClick={() => setRepayWay('handed')}>سلّمته لصاحبه</IonButton>
                </div>
              </>
            )}
            {handed && (
              <IonItem>
                <IonSelect label="صاحب العهدة" labelPlacement="stacked" interface="action-sheet" placeholder="اختر"
                  value={handedId} onIonChange={(e) => setHandedId(String(e.detail.value ?? ''))}>
                  {lenders.map((f) => <IonSelectOption key={f.id} value={f.id}>{`${f.name} — سلفته ${fmt(f.lent)}`}</IonSelectOption>)}
                </IonSelect>
              </IonItem>
            )}
            <AmountInput label={`المبلغ (${CURRENCIES.find((d) => d.code === currency)?.shortAr})`}
              value={amount} onChange={setAmount} currency={currency} />
            <IonItem>
              <IonInput label="ملاحظة (اختياري)" labelPlacement="stacked" maxlength={NOTE_MAX} value={note}
                onIonInput={(e) => setNote(e.detail.value ?? '')} />
            </IonItem>
            <IonNote color="medium" className="ohda-hint">
              {handed
                ? 'استلم المبلغ بيده: تنقص سلفتك وتنقص عهدته معاً.'
                : loanKind === 'repay'
                ? 'يعود المبلغ إلى الدرج، ويُحسب لأصحاب العُهد بنسبة ما أخذته من كل واحد.'
                : 'يُقسم على أصحاب العُهد بنسبة ما بقي لكل واحد. من رصيده صفر لا يُؤخذ منه. السلفة لا تُنقص عهدة أحد: المال ما زال له، وأنت مدين به.'}
            </IonNote>
            {preview.length > 0 && (
              <div className="club-hist">
                {preview.map((p) => (
                  <div key={p.id} className="club-h"><b>{p.name}</b><span>{fmt(p.amount)}</span></div>
                ))}
              </div>
            )}
            {handedTo && minor > 0 && !overHanded && (
              <div className="club-hist">
                <div className="club-h"><b>الباقي له عليك</b><span>{fmt(handedTo.lent - minor)}</span></div>
                <div className="club-h"><b>المتبقي من عهدته</b><span>{fmt(Math.max(0, handedTo.held - handedOver(minor, handedTo)))}</span></div>
              </div>
            )}
            {overHanded && <IonNote color="danger" className="club-err">المبلغ أكبر من سلفته عندك</IonNote>}
            {loanErr && <IonNote color="danger" className="club-err">{loanErr}</IonNote>}
            <IonButton expand="block" className="club-btn ion-margin-top" disabled={busy || !ready} onClick={saveLoan}>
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
