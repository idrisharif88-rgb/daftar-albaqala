import { useCallback, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonPage, IonTitle, IonToolbar, useIonViewWillEnter,
} from '@ionic/react';
import { formatAmount, type CurrencyCode } from '../../data/currencies';
import type { Customer } from '../../data/customers';
import { arabicDate } from '../club/messages';
import { getPerson, personArchive, type OhdaLine } from './ohda';
import { localDay } from './messages';

// A receiver's or tenant's page (Phase 50): an archive, no balance — every
// payout he received (or rent he paid), and from whose عهدة.

const OhdaPerson: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [person, setPerson] = useState<Customer | null>(null);
  const [lines, setLines] = useState<OhdaLine[]>([]);

  const load = useCallback(async () => {
    const [p, l] = await Promise.all([getPerson(id), personArchive(id)]);
    setPerson(p);
    setLines(l);
  }, [id]);
  useIonViewWillEnter(() => { void load(); });

  const tenant = person?.role === 'tenant';
  const totals = new Map<CurrencyCode, number>();
  for (const l of lines) totals.set(l.currency, (totals.get(l.currency) ?? 0) + l.amount);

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
          <div className="club-card__head"><span>{tenant ? 'مستأجر' : 'مستلم'}</span><span dir="ltr">{person?.phone}</span></div>
          {[...totals].map(([c, m]) => (
            <div key={c} className="ohda-big">{formatAmount(m, c)}<small>{tenant ? 'مجموع ما دفع' : 'مجموع ما استلم'}</small></div>
          ))}
          {totals.size === 0 && <div className="ohda-big">لا يوجد شيء بعد</div>}
        </div>
        <div className="club-hist">
          {lines.map((l) => (
            <div key={l.id} className="club-h ohda-h">
              <div>
                <b>{tenant ? 'إيجار لعهدة' : 'من عهدة'} {l.otherName}</b>
                {l.kind === 'payout' && <em className={l.on_order ? 'ohda-tag' : 'ohda-tag ohda-tag--asked'}>{l.on_order ? 'بتعليمات المرسل' : 'بطلبه'}</em>}
                <span>{arabicDate(localDay(new Date(l.created_at)))}{l.note ? ` — ${l.note}` : ''}</span>
              </div>
              <b>{formatAmount(l.amount, l.currency)}</b>
            </div>
          ))}
        </div>
      </IonContent>
    </IonPage>
  );
};

export default OhdaPerson;
