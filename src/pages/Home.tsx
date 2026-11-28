import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IonContent, IonHeader, IonPage, IonTitle, IonToolbar, IonButtons, IonButton,
  IonList, IonItem, IonLabel, IonText, IonSpinner, IonFab, IonFabButton, IonIcon,
  IonModal, IonInput, IonNote, IonSearchbar, IonSegment, IonSegmentButton,
  IonSelect, IonSelectOption, IonChip, IonFooter, useIonViewWillEnter, useIonToast,
} from '@ionic/react';
import { add, settingsOutline, personCircleOutline, checkmarkCircle } from 'ionicons/icons';
import { useAuth } from '../lib/auth';
import { listCustomers, createCustomer, type Customer } from '../data/customers';
import { getBalancesByCustomer, getTotalsByCustomer, type CurrencyTotals } from '../data/transactions';
import { runSync, getSyncHealth, needsAttention, onSyncComplete } from '../data/sync';
import SectionBar from '../features/pos/SectionBar';
import { getSettings } from '../data/settings';
import { getRates } from '../data/rates';
import { DEFAULT_RATES, type CurrencyBalance, type Rates } from '../data/currencies';
import { ROLES, roleDef, type ContactRole } from '../data/roles';
import { pickContact } from '../lib/contacts';
import BalanceSummary from '../components/BalanceSummary';
import EntryTotals from '../components/EntryTotals';
import BookTotals from '../components/BookTotals';
import { SyncWarning, SYNC_PROBLEM_TEXT } from '../components/SyncWarning';
import { phoneInput } from '../lib/digits';
import { FLAVOR } from '../flavors';
import { GOOGLE_ENABLED } from '../lib/googleDrive';
import { useDriveBackup } from '../lib/useDriveBackup';
import { isAccountActive } from '../data/account';
import WelcomeCard from '../components/WelcomeCard';
import { VerifyPhoneBanner } from '../components/VerifyPhone';

// A contact plus its locally-computed running balances (one per currency).
interface Row {
  customer: Customer;
  balances: CurrencyBalance[];
  /** ▲ / ▼ sums per currency, shown under the name. */
  totals: CurrencyTotals[];
}

// 'all' is the default tab: most books hold one kind of contact, and making a
// grocer who only has customers pick a category would be noise.
type RoleFilter = ContactRole | 'all';

// Contact list — the owner's home. Reads contacts + running balances from the
// local data layer (offline-first) and offers an "add contact" flow.
const Home: React.FC = () => {
  const { logout, driveBackupAllowed } = useAuth();
  // The round button «تحديث» does what this account has: server sync, or — for
  // an account without it — a Google Drive backup (same rules as Settings).
  // One label for both: it fits the round button, and the user never has to
  // know which one runs. `serverSync` only remembers the last answer.
  const driveOn = driveBackupAllowed && GOOGLE_ENABLED;
  const [serverSync, setServerSync] = useState(true);
  const drive = useDriveBackup();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [rates, setRates] = useState<Rates>(DEFAULT_RATES);
  const [syncProblem, setSyncProblem] = useState<string | null>(null);
  // Store name for the header — read from persisted settings (app_meta), not the
  // in-memory auth user, which is null after an app restart.
  const [storeName, setStoreName] = useState('');
  const [ownerName, setOwnerName] = useState('');

  // add-customer modal state
  const modal = useRef<HTMLIonModalElement>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  // Starts empty and must be chosen: a wrong role flips the wording of every
  // entry, and the shopkeeper build has no way to change it afterwards.
  const [role, setRole] = useState<ContactRole | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false); // synchronous double-tap guard (see CustomerDetail)
  const [syncing, setSyncing] = useState(false);
  const [presentToast] = useIonToast();

  const load = useCallback(async () => {
    // One grouped balance query for the whole list instead of one per contact —
    // the old per-row await was an N+1 across the Capacitor bridge.
    const [customers, settings, currentRates, balancesByCustomer, totalsByCustomer, health] = await Promise.all([
      listCustomers(), getSettings(), getRates(), getBalancesByCustomer(), getTotalsByCustomer(), getSyncHealth(),
    ]);
    setServerSync(await isAccountActive());
    setRows(customers.map((c) => ({
      customer: c,
      balances: balancesByCustomer.get(c.id) ?? [],
      totals: totalsByCustomer.get(c.id) ?? [],
    })));
    setStoreName(settings.storeName?.trim() ?? '');
    setOwnerName(settings.ownerName?.trim() ?? '');
    setRates(currentRates);
    setSyncProblem(needsAttention(health) ? health.status : null);
    setLoading(false);
  }, []);

  // Reload every time the page becomes active (e.g. returning from a detail
  // screen after recording a transaction) so balances stay fresh.
  useIonViewWillEnter(() => { void load(); });

  // Also reload when a sync finishes. The auto-sync at app open runs alongside
  // this screen, so without this the list sits showing pre-sync data — and the
  // warning triangle would only appear after navigating away and back.
  useEffect(() => onSyncComplete(() => { void load(); }), [load]);

  // Manual sync, then refresh the list (a pull may add customers / change balances).
  //
  // The SERVER decides which, at the moment of the tap — not a stored flag,
  // which a fresh install has not learned yet: try sync; if the server says
  // this account has no sync, back up to Drive instead.
  const sync = async () => {
    if (syncing || drive.busy) return;
    setSyncing(true);
    try {
      const r = await runSync({ force: true });
      // 'error' with no answer from the server: an account already known to
      // have no sync still gets its Drive backup. ('offline' does not — Drive
      // needs the network too, and the offline message is the true one.)
      const knownFree = r.status === 'error' && !serverSync;
      if (r.status === 'subscription' || knownFree) {
        setServerSync(false);
        if (driveOn) {
          setSyncing(false);
          await drive.backup();
          return;
        }
      } else if (r.status === 'ok' || r.status === 'partial') {
        setServerSync(true);
      }
      const toast = {
        // Success is a tiny checkmark with no text (see .toast-sync-ok): the
        // header warning triangle already covers every failure, so a clean sync
        // needs no sentence.
        ok: {
          message: '', icon: checkmarkCircle, cssClass: 'toast-sync-ok', position: 'top' as const,
          htmlAttributes: { 'aria-label': 'تمت المزامنة' },
        },
        offline: { message: SYNC_PROBLEM_TEXT.offline, color: 'medium' },
        subscription: { message: SYNC_PROBLEM_TEXT.subscription, color: 'warning' },
        error: { message: SYNC_PROBLEM_TEXT.error, color: 'danger' },
        partial: { message: SYNC_PROBLEM_TEXT.partial, color: 'warning' },
      }[r.status];
      await load();
      // Success flashes briefly — it's a confirmation, not a message. A problem
      // lingers a little longer because it asks the owner to do something.
      await presentToast({ ...toast, duration: r.status === 'ok' ? 1200 : 2600 });
    } finally {
      setSyncing(false);
    }
  };

  const resetForm = () => {
    setName(''); setPhone(''); setNote(''); setRole(null); setError(null);
  };

  // Fill name + phone from a saved contact (native picker; no-op on web).
  const chooseContact = async () => {
    try {
      const picked = await pickContact();
      if (!picked) return;
      if (picked.name) setName(picked.name);
      if (picked.phone) setPhone(picked.phone);
    } catch {
      await presentToast({ message: 'تعذّر فتح جهات الاتصال', color: 'medium', duration: 2000 });
    }
  };

  const save = async () => {
    setError(null);
    if (!role) return; // the save button stays disabled until a role is chosen
    if (!name.trim()) { setError('الاسم مطلوب'); return; }
    if (!phone.trim()) { setError('رقم الهاتف مطلوب'); return; }
    if (savingRef.current) return; // a save is already in flight — ignore the re-tap
    savingRef.current = true;
    setSaving(true);
    try {
      await createCustomer({ name, phone, note: note.trim() || null, role });
      await load();
      void runSync(); // fire-and-forget; see CustomerDetail.save
      resetForm();
      await modal.current?.dismiss();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ غير متوقع');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  };

  const term = search.trim().toLowerCase();
  // The role tab scopes the totals — the tab you are on is the book you are
  // looking at. The SEARCH term deliberately does not: a total that changes as
  // you type is a total you can't trust.
  const inScope = rows.filter((r) => roleFilter === 'all' || r.customer.role === roleFilter);
  const visible = inScope.filter((r) => {
    if (!term) return true;
    return r.customer.name.toLowerCase().includes(term) || r.customer.phone.includes(term);
  });
  // Only offer the role tabs once the book actually holds more than one kind.
  const showRoleTabs = new Set(rows.map((r) => r.customer.role)).size > 1;

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{storeName || FLAVOR.appName}</IonTitle>
          <IonButtons slot="start">
            <IonButton routerLink="/settings">
              <IonIcon slot="icon-only" icon={settingsOutline} />
            </IonButton>
          </IonButtons>
          <IonButtons slot="end">
            {/* Standing warning that the book isn't fully backed up. Tapping it
                retries the sync, so the fix is one press from where the problem
                is shown. */}
            {syncProblem && (
              <SyncWarning
                onRetry={() => { void sync(); }}
                busy={syncing}
                label={SYNC_PROBLEM_TEXT[syncProblem]}
              />
            )}
            <IonButton onClick={logout}>خروج</IonButton>
          </IonButtons>
        </IonToolbar>
        <IonToolbar>
          <IonSearchbar
            value={search}
            onIonInput={(e) => setSearch(e.detail.value ?? '')}
            placeholder="بحث بالاسم أو الهاتف"
          />
        </IonToolbar>
        {showRoleTabs && (
          <IonToolbar>
            <IonSegment
              value={roleFilter}
              onIonChange={(e) => setRoleFilter((e.detail.value as RoleFilter) ?? 'all')}
            >
              <IonSegmentButton value="all">الكل</IonSegmentButton>
              {ROLES.map((r) => (
                <IonSegmentButton key={r.role} value={r.role}>{r.pluralAr}</IonSegmentButton>
              ))}
            </IonSegment>
          </IonToolbar>
        )}
      </IonHeader>

      <IonContent>
        <VerifyPhoneBanner />
        {!search && <WelcomeCard name={ownerName} storeName={storeName} />}
        {loading ? (
          <div className="ion-text-center ion-padding">
            <IonSpinner name="crescent" />
          </div>
        ) : rows.length === 0 ? (
          <IonText color="medium">
            <p className="ion-text-center ion-padding">
              لا توجد جهات بعد. أضف أول جهة بالزر بالأسفل ➕
            </p>
          </IonText>
        ) : visible.length === 0 ? (
          <IonText color="medium">
            <p className="ion-text-center ion-padding">لا توجد نتائج للبحث.</p>
          </IonText>
        ) : (
          // Tapping a row opens the customer detail (transactions + add
          // debt/payment).
          <IonList>
            {visible.map(({ customer, balances, totals }) => (
              <IonItem key={customer.id} button routerLink={`/customers/${customer.id}`}>
                <IonLabel>
                  <h2>{customer.name}</h2>
                  <p>{customer.phone}</p>
                  <EntryTotals role={customer.role} totals={totals} variant="row" />
                  {/* The role chip only earns its space in a mixed book. */}
                  {showRoleTabs && (
                    <IonChip outline color="medium" style={{ height: 20, fontSize: '0.7em' }}>
                      {roleDef(customer.role).labelAr}
                    </IonChip>
                  )}
                </IonLabel>
                <BalanceSummary slot="end" balances={balances} rates={rates} compact />
              </IonItem>
            ))}
          </IonList>
        )}

        {/* Manual sync — a big round olive button below the list. */}
        {!loading && (
          <button type="button" className="sync-round-btn" onClick={sync} disabled={syncing || !!drive.busy}>
            {syncing || drive.busy
              ? <IonSpinner name="crescent" />
              : 'تحديث'}
          </button>
        )}

        <IonFab slot="fixed" vertical="bottom" horizontal="start">
          <IonFabButton onClick={async () => {
            resetForm();
            void modal.current?.present();
          }}>
            <IonIcon icon={add} />
          </IonFabButton>
        </IonFab>

        <IonModal ref={modal} onDidDismiss={resetForm}>
          <IonHeader>
            <IonToolbar>
              <IonTitle>جهة جديدة</IonTitle>
              <IonButtons slot="end">
                <IonButton onClick={() => modal.current?.dismiss()}>إلغاء</IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent className="ion-padding">
            <IonItem>
              <IonLabel position="stacked">الاسم</IonLabel>
              <IonInput
                value={name}
                onIonInput={(e) => setName(e.detail.value ?? '')}
                placeholder="الاسم"
              />
            </IonItem>
            <IonItem>
              <IonLabel position="stacked">الصفة</IonLabel>
              <IonSelect
                value={role}
                placeholder="اختر الصفة"
                onIonChange={(e) => setRole(e.detail.value as ContactRole)}
                interface="popover"
              >
                {ROLES.map((r) => (
                  <IonSelectOption key={r.role} value={r.role}>{r.labelAr}</IonSelectOption>
                ))}
              </IonSelect>
            </IonItem>
            <IonButton
              expand="block"
              fill="outline"
              onClick={chooseContact}
              className="ion-margin-top"
            >
              <IonIcon slot="start" icon={personCircleOutline} />
              جهات الاتصال
            </IonButton>
            <IonItem>
              <IonLabel position="stacked">رقم الهاتف</IonLabel>
              <IonInput
                type="tel"
                inputmode="tel"
                value={phone}
                onIonInput={(e) => setPhone(phoneInput(e.detail.value ?? ''))}
                placeholder="7XXXXXXXX"
              />
            </IonItem>
            <IonItem>
              <IonLabel position="stacked">ملاحظة (اختياري)</IonLabel>
              <IonInput
                value={note}
                onIonInput={(e) => setNote(e.detail.value ?? '')}
              />
            </IonItem>

            {error && (
              <IonNote color="danger" className="ion-padding-start">
                <IonText>{error}</IonText>
              </IonNote>
            )}

            <IonButton expand="block" onClick={save} disabled={saving || !role} className="ion-margin-top">
              {saving ? <IonSpinner name="crescent" /> : 'حفظ'}
            </IonButton>
          </IonContent>
        </IonModal>
      </IonContent>

      {/* Standing book total. Outside IonContent so it stays pinned while the
          contact list scrolls. */}
      <IonFooter>
        {!loading && <BookTotals balances={inScope.map((r) => r.balances)} rates={rates} />}
        <SectionBar />
      </IonFooter>
    </IonPage>
  );
};

export default Home;
