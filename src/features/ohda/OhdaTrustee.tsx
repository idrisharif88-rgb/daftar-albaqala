import { useCallback, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonItem, IonList, IonModal, IonNote,
  IonPage, IonSegment, IonSegmentButton, IonSelect, IonSelectOption, IonTitle, IonToolbar,
  useIonAlert, useIonToast, useIonViewWillEnter,
} from '@ionic/react';
import AmountInput from '../../components/AmountInput';
import NoteInput from '../../components/NoteInput';
import { CURRENCIES, formatAmount, type CurrencyCode } from '../../data/currencies';
import { toMinor } from '../../data/money';
import { runSync } from '../../data/sync';
import { getSettings, messageSender } from '../../data/settings';
import type { Customer } from '../../data/customers';
import { useContactNotifier } from '../../lib/useContactNotifier';
import { getPhone } from '../../lib/storage';
import { arabicDate } from '../club/messages';
import { trusteeView, type TrusteeView } from './math';
import {
  NOTE_MAX, ensureSelfRecipient, getPerson, listPeople, payoutReason, payoutReasons, recordIn, recordPayout, setLoanNote, trusteeFunds, trusteeHistory, type OhdaLine,
} from './ohda';
import { inNotice, localDay, payoutNotice, payoutReceipt, rentReceipt } from './messages';
import { getOhdaPrefs } from './prefs';
import { useSecondNotice } from './useSecondNotice';
import { useOhdaCurrency } from './useOhdaCurrency';
import PersonSheet from './PersonSheet';

// A sender's page (Phase 50): what is still held for him per currency, what
// the shop borrowed from it, ▼ صرف (to a receiver) and ▲ استلام (a transfer
// or rent), and the history with who received each payout and why.

type Sheet = 'payout' | 'in' | null;

/** The receivers list's «أنا» before the shop owner's own row exists. */
const SELF = '__self__';
const digits = (p: string) => p.replace(/[^\d+]/g, '');

const KIND_AR: Record<OhdaLine['kind'], string> = {
  transfer: 'حوالة', rent: 'إيجار', payout: 'صرف', loan: 'سلفة لي', repay: 'سداد سلفة',
};

const OhdaTrustee: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [presentToast] = useIonToast();
  const [presentAlert] = useIonAlert();
  const notifyContact = useContactNotifier();
  // The signed-in owner's number (kept by the session; `user` is empty after a restart).
  const ownerPhone = digits(getPhone() ?? '');
  const secondNotice = useSecondNotice();
  const [person, setPerson] = useState<Customer | null>(null);
  const [views, setViews] = useState<{ currency: CurrencyCode; v: TrusteeView; held: number }[]>([]);
  const [history, setHistory] = useState<OhdaLine[]>([]);
  const [recipients, setRecipients] = useState<Customer[]>([]);
  const [tenants, setTenants] = useState<Customer[]>([]);

  const load = useCallback(async () => {
    const [p, h, r, t] = await Promise.all([
      getPerson(id), trusteeHistory(id), listPeople('recipient'), listPeople('tenant'),
    ]);
    const perCurrency = await Promise.all(CURRENCIES.map(async (c) => {
      const f = (await trusteeFunds(c.code)).find((x) => x.id === id);
      return f ? { currency: c.code, v: trusteeView(f), held: f.held } : null;
    }));
    setPerson(p);
    setHistory(h);
    setRecipients(r);
    setTenants(t);
    setViews(perCurrency.filter((x): x is NonNullable<typeof x> => !!x && (x.held !== 0 || x.v.lent !== 0)));
  }, [id]);
  useIonViewWillEnter(() => { void load(); });

  // ---- the two sheets ----
  const [sheet, setSheet] = useState<Sheet>(null);
  const [currency, setCurrency] = useOhdaCurrency();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [otherId, setOtherId] = useState<string>('');
  // null: not answered yet (only asked of money handed to its own sender).
  const [onOrder, setOnOrder] = useState<boolean | null>(true);
  const [inKind, setInKind] = useState<'transfer' | 'rent'>('transfer');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<'recipient' | 'tenant' | null>(null);

  const open = (s: Sheet) => {
    setAmount(''); setNote(''); setOtherId(''); setOnOrder(true); setInKind('transfer'); setErr(null);
    setSheet(s);
  };
  // His own money: «طلبها بنفسه» and «سداد سلفة سابقة» are different books to
  // read later, so neither is assumed.
  const chooseOther = (next: string) => { setOtherId(next); setOnOrder(next === id ? null : true); };
  const chooseReason = (ordered: boolean) => { setOnOrder(ordered); setErr(null); };
  const reasons = payoutReasons(otherId === id);
  const heldNow = (c: CurrencyCode) => views.find((x) => x.currency === c)?.held ?? 0;

  // The shop owner's own receiver row, if he has taken money before.
  const selfRow = ownerPhone ? recipients.find((r) => digits(r.phone) === ownerPhone) ?? null : null;

  const save = async () => {
    if (!person || busy) return;
    const minor = amount.trim() ? toMinor(Number(amount)) : 0;
    if (!(minor > 0)) { setErr('أدخل مبلغاً صحيحاً'); return; }
    const toSelf = sheet === 'payout' && (otherId === SELF || (!!selfRow && otherId === selfRow.id));
    const needsOther = sheet === 'payout' || inKind === 'rent';
    // «قايد نفسه»: his own money handed to him.
    const toHimself = sheet === 'payout' && otherId === person.id;
    const other = toHimself ? person : [...recipients, ...tenants].find((x) => x.id === otherId) ?? null;
    if (needsOther && !toSelf && !other) { setErr(sheet === 'payout' ? 'اختر المستلم' : 'اختر المستأجر'); return; }
    if (sheet === 'payout' && onOrder === null) { setErr('اختر السبب'); return; }
    const ordered = onOrder !== false;
    setBusy(true);
    setErr(null);
    try {
      const [settings, prefs] = await Promise.all([getSettings(), getOhdaPrefs()]);
      const shop = messageSender(settings);
      const day = localDay();
      // «إشعارات العُهد» off → the move is written and nobody is told.
      const tell = prefs.notify;
      const forTrustee = `إشعار إلى ${person.name} (صاحب العهدة)`;
      let recorded = true;
      if (sheet === 'payout') {
        const heldAfter = heldNow(currency) - minor;
        const to = toSelf ? await ensureSelfRecipient(ownerPhone) : other!;
        const commit = async () => {
          await recordPayout({ trusteeId: id, recipientId: to.id, recipientName: to.name, amount: minor, currency, onOrder: ordered, note });
        };
        const toTrustee = payoutNotice({
          shop, recipientName: to.name, toHimself, amount: minor, currency, onOrder: ordered, heldAfter, toShop: toSelf, day,
        });
        if (!tell) {
          await commit();
        } else if (toSelf || toHimself) {
          // Receiver and teller (or receiver and sender) are one person: only
          // the sender is told, once, and the move hangs on it.
          recorded = await notifyContact({
            customerId: id, type: 'debt', amount: minor, currency, note: '', commit,
            compose: () => toTrustee, header: forTrustee,
          });
        } else {
          // Proof to the receiver first; the payout is written only if it goes out.
          recorded = await notifyContact({
            customerId: to.id, type: 'debt', amount: minor, currency, note: '', commit,
            compose: () => payoutReceipt({ shop, trusteeName: person.name, amount: minor, currency, day }),
            header: `إشعار إلى ${to.name} (المستلم)`,
          });
          if (recorded) await secondNotice(person.phone, forTrustee, toTrustee);
        }
      } else {
        const heldAfter = heldNow(currency) + minor;
        const commit = async () => {
          await recordIn({ trusteeId: id, kind: inKind, amount: minor, currency, tenantId: other?.id ?? null, tenantName: other?.name ?? null, note });
        };
        const toTrustee = inNotice({ shop, kind: inKind, tenantName: other?.name, amount: minor, currency, heldAfter, day });
        if (!tell) {
          await commit();
        } else if (inKind === 'rent' && other) {
          recorded = await notifyContact({
            customerId: other.id, type: 'payment', amount: minor, currency, note: '', commit,
            compose: () => rentReceipt({ shop, amount: minor, currency, day }),
            header: `إشعار إلى ${other.name} (المستأجر)`,
          });
          if (recorded) await secondNotice(person.phone, forTrustee, toTrustee);
        } else {
          recorded = await notifyContact({
            customerId: id, type: 'payment', amount: minor, currency, note: '', commit,
            compose: () => toTrustee, header: forTrustee,
          });
        }
      }
      if (!recorded) return; // the notice was cancelled — nothing recorded
      setSheet(null);
      void runSync();
      void presentToast({ message: 'تم الحفظ ✓', duration: 1500, color: 'success' });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذّر الحفظ');
    } finally {
      setBusy(false);
    }
  };

  // A loan's note can be written any time later; its amount and date cannot.
  const editNote = (h: OhdaLine) => {
    const { batch_id: batchId } = h;
    if (!batchId) return;
    void presentAlert({
      header: `ملاحظة: ${KIND_AR[h.kind]}`,
      message: 'تظهر عند كل صاحب عهدة تشمله هذه العملية.',
      inputs: [{ name: 'note', type: 'textarea', value: h.note ?? '', placeholder: 'اكتب الملاحظة', cssClass: 'ohda-note-box', attributes: { maxlength: NOTE_MAX } }],
      buttons: [
        { text: 'إلغاء', role: 'cancel' },
        {
          text: 'حفظ',
          handler: (v: { note?: string }) => {
            setLoanNote(batchId, v.note ?? '')
              .then(() => { void runSync(); return load(); })
              .catch(() => presentToast({ message: 'تعذّر حفظ الملاحظة', duration: 2500, color: 'danger' }));
          },
        },
      ],
    });
  };

  // Payouts: «أنا» first (the owner taking money himself), then the receivers.
  const options = sheet === 'payout'
    ? [
      ...(ownerPhone ? [{ id: selfRow?.id ?? SELF, name: 'أنا (صاحب المحل)' }] : []),
      ...(person ? [{ id: person.id, name: `${person.name} نفسه (صاحب العهدة)` }] : []),
      ...recipients.filter((r) => r.id !== selfRow?.id),
    ]
    : tenants;
  const lineDate = (iso: string) => arabicDate(localDay(new Date(iso)));
  const sign = (k: OhdaLine['kind']) => (k === 'payout' ? '−' : k === 'transfer' || k === 'rent' ? '+' : '');

  return (
    <IonPage className="club ohda">
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start"><IonBackButton defaultHref="/ohda" text="" /></IonButtons>
          <IonTitle>{person?.name ?? ''}</IonTitle>
          <IonButtons slot="end"><IonButton routerLink={`/ohda/report/${id}`}>تقرير</IonButton></IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <div className="club-card">
          <div className="club-card__head"><span>صاحب عهدة</span><span dir="ltr">{person?.phone}</span></div>
          {views.length === 0 && <div className="ohda-big">لا توجد عهدة بعد</div>}
          {views.map(({ currency: c, v }) => (
            <div key={c} className="ohda-standing">
              {v.owesShop
                ? <div className="ohda-big ohda-red">{formatAmount(v.owesShop, c)}<small>عليه لي — صُرف له أكثر مما أرسل</small></div>
                : <div className="ohda-big">{formatAmount(v.held, c)}<small>المتبقي من عهدته</small></div>}
              {v.lent > 0 && <div className="club-money club-money--sub"><span>منها سلفة عندك</span><em>{formatAmount(v.lent, c)}</em></div>}
              {v.shopOwesExtra > 0 && (
                <div className="club-money ohda-red"><span>عليّ له فوق عهدته</span><em>{formatAmount(v.shopOwesExtra, c)}</em></div>
              )}
            </div>
          ))}
        </div>
        <div className="club-acts">
          <IonButton className="ohda-out" onClick={() => open('payout')}>▼ صرف</IonButton>
          <IonButton className="ohda-in" onClick={() => open('in')}>▲ استلام</IonButton>
        </div>

        <div className="club-hist">
          {history.length === 0 && <p className="club-empty">لا توجد حركات بعد.</p>}
          {history.map((h) => (
            <div key={h.id} className="club-h ohda-h">
              <div>
                <b>{KIND_AR[h.kind]}{h.otherName ? ` · ${h.otherName}` : ''}</b>
                {h.kind === 'payout' && <em className={h.on_order ? 'ohda-tag' : 'ohda-tag ohda-tag--asked'}>{payoutReason(h)}</em>}
                <span>{lineDate(h.created_at)}{h.note ? ` — ${h.note}` : ''}</span>
                {h.batch_id && (
                  <button type="button" className="ohda-note" onClick={() => editNote(h)}>
                    {h.note ? 'تعديل الملاحظة' : 'إضافة ملاحظة'}
                  </button>
                )}
              </div>
              <b className={h.kind === 'payout' ? 'ohda-red' : h.kind === 'loan' || h.kind === 'repay' ? '' : 'ohda-green'}>
                {sign(h.kind)}{formatAmount(h.amount, h.currency)}
              </b>
            </div>
          ))}
        </div>

        <IonModal isOpen={sheet !== null} onDidDismiss={() => setSheet(null)} className="club-sheet">
          <IonHeader>
            <IonToolbar>
              <IonTitle>{sheet === 'payout' ? 'صرف من العهدة' : 'استلام للعهدة'}</IonTitle>
              <IonButtons slot="end"><IonButton onClick={() => setSheet(null)}>إلغاء</IonButton></IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent className="ion-padding">
            {sheet === 'in' && (
              <IonSegment value={inKind} onIonChange={(e) => { setInKind(e.detail.value as 'transfer' | 'rent'); setOtherId(''); }}>
                <IonSegmentButton value="transfer">حوالة</IonSegmentButton>
                <IonSegmentButton value="rent">إيجار</IonSegmentButton>
              </IonSegment>
            )}
            <IonList>
              {(sheet === 'payout' || inKind === 'rent') && (
                <IonItem>
                  <IonSelect label={sheet === 'payout' ? 'المستلم' : 'المستأجر'} labelPlacement="stacked" interface="action-sheet"
                    placeholder="اختر" value={otherId} onIonChange={(e) => chooseOther(String(e.detail.value ?? ''))}>
                    {options.map((o) => <IonSelectOption key={o.id} value={o.id}>{o.name}</IonSelectOption>)}
                  </IonSelect>
                </IonItem>
              )}
            </IonList>
            {(sheet === 'payout' || inKind === 'rent') && (
              <IonButton fill="clear" size="small" onClick={() => setAdding(sheet === 'payout' ? 'recipient' : 'tenant')}>
                ➕ {sheet === 'payout' ? 'مستلم جديد' : 'مستأجر جديد'}
              </IonButton>
            )}
            <IonSegment className="ohda-cur" value={currency} onIonChange={(e) => setCurrency(e.detail.value as CurrencyCode)}>
              {CURRENCIES.map((c) => <IonSegmentButton key={c.code} value={c.code}>{c.shortAr}</IonSegmentButton>)}
            </IonSegment>
            <IonList>
              <AmountInput value={amount} onChange={setAmount} currency={currency} />
              <NoteInput value={note} onChange={setNote} maxlength={NOTE_MAX} />
            </IonList>
            {sheet === 'payout' && (
              <div className="club-two ion-margin-top">
                <IonButton className={onOrder ? 'club-btn' : 'club-btn-out'} fill={onOrder ? 'solid' : 'outline'} onClick={() => chooseReason(true)}>
                  {reasons.true}
                </IonButton>
                <IonButton className={onOrder === false ? 'club-btn' : 'club-btn-out'} fill={onOrder === false ? 'solid' : 'outline'} onClick={() => chooseReason(false)}>
                  {reasons.false}
                </IonButton>
              </div>
            )}
            {sheet === 'payout' && otherId === id && onOrder === false && (
              <IonNote color="medium" className="ohda-hint">
                لسداد سجّلته من قبل على أنه رجع إلى الدرج: ينقص عهدته فقط. السداد الجديد من زر «سداد السلفة».
              </IonNote>
            )}
            {sheet === 'payout' && amount.trim() && heldNow(currency) - toMinor(Number(amount)) < 0 && (
              <IonNote color="warning" className="ohda-hint">
                المبلغ أكبر من عهدته: سيصبح «عليه لي» ويُصرف من العُهد الأخرى، ويصله إشعار بأنه ملتزم بالسداد.
              </IonNote>
            )}
            {err && <IonNote color="danger" className="club-err">{err}</IonNote>}
            <IonButton expand="block" className="club-btn ion-margin-top" disabled={busy} onClick={save}>حفظ</IonButton>
          </IonContent>
        </IonModal>

        <PersonSheet role={adding} onClose={() => setAdding(null)}
          onSaved={(newId) => { setAdding(null); void load().then(() => setOtherId(newId)); }} />
      </IonContent>
    </IonPage>
  );
};

export default OhdaTrustee;
