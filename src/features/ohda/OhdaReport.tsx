import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import {
  IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonPage, IonSegment, IonSegmentButton,
  IonTitle, IonToolbar, useIonToast, useIonViewWillEnter,
} from '@ionic/react';
import { CURRENCIES, type CurrencyCode } from '../../data/currencies';
import type { Customer } from '../../data/customers';
import { getSettings, messageSender } from '../../data/settings';
import { ShareCancelledError } from '../../lib/shareTarget';
import { webPrintPdf, webSharePdf } from '../../lib/webPdf';
import { printPdfFile, sharePdf } from '../pos/pdfPages';
import { localDay } from './messages';
import { getPerson, ohdaMovements } from './ohda';
import {
  periodRange, personReport, sectionReport, trusteeReport,
  type Movement, type Period, type PeriodKey, type ReportCell, type ReportDoc, type ReportTable,
} from './report';
import { buildReportPdf, type ReportFile } from './reportPdf';
import { useOhdaCurrency } from './useOhdaCurrency';

// «تقرير» — the whole section (/ohda/report) or one person (/ohda/report/:id),
// for a period, in one currency: on the screen, on paper, or sent as a PDF.

const PERIOD_AR: Record<PeriodKey, string> = {
  all: 'الكل', month: 'هذا الشهر', lastMonth: 'الشهر الماضي', custom: 'من – إلى',
};
const isWeb = () => Capacitor.getPlatform() === 'web';

function buildDoc(moves: Movement[], person: Customer | null, period: Period, currency: CurrencyCode): ReportDoc {
  if (!person) return sectionReport(moves, period, currency);
  if (person.role === 'recipient' || person.role === 'tenant') {
    return personReport(moves, { id: person.id, name: person.name, role: person.role }, period, currency);
  }
  return trusteeReport(moves, person, period, currency);
}

const Cells: React.FC<{ table: ReportTable; cells: ReportCell[] }> = ({ table, cells }) => (
  <tr>
    {cells.map((c, i) => (
      <td key={i} className={[table.columns[i].num && 'ohda-rep__num', c.tone && `ohda-${c.tone}`].filter(Boolean).join(' ')}>
        <bdi>{c.text}</bdi>
      </td>
    ))}
  </tr>
);

const OhdaReport: React.FC = () => {
  const { id } = useParams<{ id?: string }>();
  const [presentToast] = useIonToast();
  const [currency, setCurrency] = useOhdaCurrency();
  const [periodKey, setPeriodKey] = useState<PeriodKey>('all');
  const [custom, setCustom] = useState<Period>(() => periodRange('month', { from: null, to: null }));
  const [data, setData] = useState<{ moves: Movement[]; person: Customer | null; shop: string } | null>(null);
  const [file, setFile] = useState<ReportFile | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const [moves, person, settings] = await Promise.all([
        ohdaMovements(currency), id ? getPerson(id) : null, getSettings(),
      ]);
      // A person who is gone must not turn into the whole section's report.
      if (id && !person) throw new Error('person not found');
      setData({ moves, person, shop: messageSender(settings) });
      setFailed(false);
    } catch {
      setData(null);
      setFailed(true);
    }
  }, [currency, id]);
  useEffect(() => { void load(); }, [load]);
  useIonViewWillEnter(() => { void load(); }, [load]);

  const doc = useMemo(
    () => data && buildDoc(data.moves, data.person, periodRange(periodKey, custom), currency),
    [data, periodKey, custom, currency],
  );

  // Ready before the tap: an iPhone opens its share sheet only straight from one.
  useEffect(() => {
    setFile(null);
    if (!doc || !data) return undefined;
    let stale = false;
    buildReportPdf(doc, data.shop)
      .then((f) => { if (!stale) setFile(f); })
      .catch(() => { if (!stale) setFailed(true); });
    return () => { stale = true; };
  }, [doc, data]);

  const send = async (how: 'print' | 'share') => {
    if (!file || !doc) return;
    const { base64, filename } = file;
    try {
      if (isWeb()) await (how === 'print' ? webPrintPdf : webSharePdf)(base64, filename);
      else if (how === 'print') await printPdfFile(base64, filename.replace(/\.pdf$/, ''));
      else await sharePdf(base64, filename, doc.title);
    } catch (err) {
      if (err instanceof ShareCancelledError) return;
      void presentToast({ message: how === 'print' ? 'تعذّرت الطباعة' : 'تعذّر إرسال الملف', duration: 2500, color: 'danger' });
    }
  };

  return (
    <IonPage className="club ohda">
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start"><IonBackButton defaultHref="/ohda" text="" /></IonButtons>
          <IonTitle>تقرير</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <IonSegment className="ohda-cur" value={currency} onIonChange={(e) => setCurrency(e.detail.value as CurrencyCode)}>
          {CURRENCIES.map((c) => <IonSegmentButton key={c.code} value={c.code}>{c.shortAr}</IonSegmentButton>)}
        </IonSegment>
        <IonSegment className="ohda-cur" value={periodKey} onIonChange={(e) => setPeriodKey(e.detail.value as PeriodKey)}>
          {(Object.keys(PERIOD_AR) as PeriodKey[]).map((p) => (
            <IonSegmentButton key={p} value={p}>{PERIOD_AR[p]}</IonSegmentButton>
          ))}
        </IonSegment>
        {periodKey === 'custom' && (
          <div className="ohda-dates">
            <label>من
              <input type="date" value={custom.from ?? ''} max={custom.to ?? localDay()}
                onChange={(e) => setCustom({ ...custom, from: e.target.value || null })} />
            </label>
            <label>إلى
              <input type="date" value={custom.to ?? ''} min={custom.from ?? undefined}
                onChange={(e) => setCustom({ ...custom, to: e.target.value || null })} />
            </label>
          </div>
        )}

        <div className="club-acts ohda-acts">
          <IonButton className="club-btn" disabled={!file} onClick={() => void send('print')}>طباعة</IonButton>
          <IonButton className="club-btn-out" fill="outline" disabled={!file} onClick={() => void send('share')}>إرسال PDF</IonButton>
        </div>

        {failed && <p className="club-empty">تعذّر إعداد التقرير.</p>}
        {doc && (
          <div className="ohda-rep">
            <div><h2>{doc.title}</h2><p>{doc.subtitle}</p></div>
            {doc.tables.map((t, i) => (
              <div key={i}>
                {t.heading && <h3>{t.heading}</h3>}
                {t.rows.length === 0 ? <p>لا توجد حركات في هذه الفترة</p> : (
                  <div className="ohda-rep__scroll">
                    <table>
                      <thead><tr>{t.columns.map((c) => <th key={c.title}>{c.title}</th>)}</tr></thead>
                      <tbody>{t.rows.map((r, n) => <Cells key={n} table={t} cells={r} />)}</tbody>
                      {t.total && <tfoot><Cells table={t} cells={t.total} /></tfoot>}
                    </table>
                  </div>
                )}
              </div>
            ))}
            {doc.summary.length > 0 && (
              <dl>{doc.summary.map((s) => <div key={s.label}><dt>{s.label}</dt><dd><bdi>{s.value}</bdi></dd></div>)}</dl>
            )}
          </div>
        )}
      </IonContent>
    </IonPage>
  );
};

export default OhdaReport;
