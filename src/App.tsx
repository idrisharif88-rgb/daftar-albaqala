import { useEffect, useRef } from 'react';
import { Redirect, Route } from 'react-router-dom';
import {
  IonApp, IonRouterOutlet, setupIonicReact, useIonRouter, useIonAlert,
} from '@ionic/react';
import { IonReactRouter } from '@ionic/react-router';
import { App as CapacitorApp } from '@capacitor/app';
import Home from './pages/Home';
import CustomerDetail from './pages/CustomerDetail';
import Items from './pages/Items';
import ProductsPage from './features/pos/ProductsPage';
import TodayPage from './features/pos/TodayPage';
import SellPage from './features/pos/SellPage';
import HistoryPage from './features/pos/HistoryPage';
import StaffPage from './features/pos/StaffPage';
import StaffReportPage from './features/pos/StaffReportPage';
import { ChatPage, ChatThreadPage } from './features/pos/ChatPage';
import StaffAccountPage from './features/pos/StaffAccountPage';
import NotesPage from './features/pos/NotesPage';
import SyncConsentPrompt from './components/SyncConsentPrompt';
import DeviceUserPrompt from './components/DeviceUserPrompt';
import { VerifyPhoneModal } from './components/VerifyPhone';
import AccountLock, { ActivatedToast } from './components/AccountLock';
import BrandIntro from './components/BrandIntro';
import AppTour from './features/tour/AppTour';
import ClubIntro from './features/club/ClubIntro';
import { firstPosTab, usePosTabs } from './features/pos/PosFooter';
import Invoice from './pages/Invoice';
import ClubHome from './features/club/ClubHome';
import ClubMember from './features/club/ClubMember';
import OhdaHome from './features/ohda/OhdaHome';
import OhdaTrustee from './features/ohda/OhdaTrustee';
import OhdaPerson from './features/ohda/OhdaPerson';
import OhdaReport from './features/ohda/OhdaReport';
import ClubPackages from './features/club/ClubPackages';
import Settings from './pages/Settings';
import Login from './pages/Login';
import Welcome from './pages/Welcome';
import UpdatesNotebook from './pages/UpdatesNotebook';
import BiometricGate from './components/BiometricGate';
import SplashIntro from './components/SplashIntro';
import UpdateBar from './components/UpdateBar';
import { FLAVOR } from './flavors';
import { POS_ENABLED } from './config';
import { requestPosSync, runPosSync } from './features/pos/posSync';
import { setPosKick } from './features/pos/posSyncKick';
import { AppearanceProvider } from './theme/appearance';
import { AuthProvider, useAuth } from './lib/auth';
import { getSyncHealth, runSync } from './data/sync';
import { kickReminders } from './data/reminders';
import { dailyBackupIfDue } from './data/driveBackup';
import { GOOGLE_ENABLED, linkedEmail } from './lib/googleDrive';

/* Core CSS required for Ionic components to work properly */
import '@ionic/react/css/core.css';

/* Basic CSS for apps built with Ionic */
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';

/* Optional CSS utils that can be commented out */
import '@ionic/react/css/padding.css';
import '@ionic/react/css/float-elements.css';
import '@ionic/react/css/text-alignment.css';
import '@ionic/react/css/text-transformation.css';
import '@ionic/react/css/flex-utils.css';
import '@ionic/react/css/display.css';

/* Night mode: Ionic's dark palette, switched by the `.ion-palette-dark` class
 * on <html> (theme/appearance.tsx) — following the phone, not forced. */
import '@ionic/react/css/palettes/dark.class.css';

/* Theme variables */
import './theme/variables.css';

setupIonicReact();

// Background sync for signed-in users: once on app open, and again whenever the
// network returns. Best-effort and silent — failures (offline, 402) are swallowed
// here; the manual button on Settings surfaces a status. Renders nothing.
const AutoSync: React.FC = () => {
  const { isAuthenticated, staff } = useAuth();
  // A staff member has no ledger: their token opens /pos-sync only.
  const ledger = isAuthenticated && !staff;
  useEffect(() => {
    if (!ledger) return;
    void runSync({ force: true }); // app open: also where an activation is noticed
    kickReminders(); // the automatic-reminder outbox (direct build only)
    const onOnline = () => void runSync();
    window.addEventListener('online', onOnline);
    // The `online` event alone is not enough: on the owner's Note 9 it never
    // fired after airplane mode, and the warning triangle stayed up until a
    // tap. So while the last run failed for lack of a network, try again every
    // 15 s — only with the app on screen, and never for a refusal (402) or a
    // partial push, which retrying would not fix.
    const heartbeat = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void getSyncHealth().then((h) => {
        if (h.status === 'offline' || h.status === 'server' || h.status === 'error') void runSync();
      });
    }, 15000);
    return () => { clearInterval(heartbeat); window.removeEventListener('online', onOnline); };
  }, [ledger]);
  return null;
};

// Sync of the point-of-sale section, for an account that has it: once on app
// open, whenever the network returns, and at once after anything changes (the
// data layer calls the kick; sales made during a run share the next one). Silent: an account
// without server sync gets a 402, which is simply "nothing to do".
const PosAutoSync: React.FC = () => {
  const { isAuthenticated, isOwner, posAllowed } = useAuth();
  const allowed = isAuthenticated && POS_ENABLED && (isOwner || posAllowed);
  useEffect(() => {
    if (!allowed) return undefined;
    // Instantly, in the background, after every change (a sale, stock, a note).
    setPosKick(requestPosSync);
    void runPosSync();
    const onOnline = () => void runPosSync();
    window.addEventListener('online', onOnline);
    return () => {
      setPosKick(null);
      window.removeEventListener('online', onOnline);
    };
  }, [allowed]);
  return null;
};

// The daily Google Drive backup — only for an account the owner granted it to,
// and only once the grocer has linked his Google account. On launch and on
// every return to the app; never opens Google's window (a token that cannot be
// renewed silently waits for «نسخ الآن» in Settings).
const DriveDailyBackup: React.FC = () => {
  const { driveBackupAllowed } = useAuth();
  useEffect(() => {
    if (!driveBackupAllowed || !GOOGLE_ENABLED) return undefined;
    const run = () => { if (linkedEmail()) dailyBackupIfDue().catch(() => undefined); };
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };
    run();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [driveBackupAllowed]);
  return null;
};

// Android hardware back button: close any open overlay first, otherwise
// navigate to the previous screen. At the root (home / login) there is nowhere
// to go back to, so we ask for confirmation before leaving the app — a proper
// dialog, not a disappearing toast the owner has to catch and act on in 2s.
// Must live inside IonReactRouter so useIonRouter() has the router context.
const HardwareBack: React.FC = () => {
  const router = useIonRouter();
  const [presentAlert] = useIonAlert();
  // One confirmation at a time — repeated back presses must not stack dialogs.
  const confirming = useRef(false);
  useEffect(() => {
    const onBack = (ev: Event) => {
      (ev as CustomEvent).detail.register(10, (_processNext: () => void) => {
        // If an overlay (currency/language popover, a modal, an alert...) is on
        // screen, dismiss IT and stop — otherwise the page navigates back while
        // the overlay stays orphaned on top. We find the topmost visible overlay
        // by checking it's actually rendered (not just present in the DOM). This
        // also means a back press while the exit dialog is open simply closes
        // it — i.e. "stay", which is the safe default.
        const overlays = Array.from(
          document.querySelectorAll<HTMLElement & { dismiss?: () => Promise<unknown> }>(
            'ion-modal, ion-popover, ion-action-sheet, ion-alert, ion-picker'
          )
        );
        const open = overlays.reverse().find(
          (o) => o.offsetWidth > 0 && o.offsetHeight > 0 && typeof o.dismiss === 'function'
        );
        if (open) { void open.dismiss?.(); return; }
        if (router.canGoBack()) { router.goBack(); return; }
        // At the root: confirm before exiting.
        if (confirming.current) return;
        confirming.current = true;
        void presentAlert({
          header: 'إغلاق التطبيق',
          message: `هل تريد إغلاق ${FLAVOR.appName}؟`,
          cssClass: 'exit-alert',
          buttons: [
            { text: 'بقاء', role: 'cancel', cssClass: 'alert-stay' },
            {
              text: 'خروج',
              role: 'destructive',
              cssClass: 'alert-exit',
              handler: () => { void CapacitorApp.exitApp(); },
            },
          ],
          onDidDismiss: () => { confirming.current = false; },
        });
      });
    };
    document.addEventListener('ionBackButton', onBack);
    return () => document.removeEventListener('ionBackButton', onBack);
  }, [router]);
  return null;
};

// Routes depend on auth state: signed-in users get the app, everyone else is
// sent to /welcome — including on logout, so leaving the app lands on the same
// first screen as opening it. Kept inside AuthProvider so useAuth() is available.
const Routes: React.FC = () => {
  const { isAuthenticated, isOwner, posAllowed, staff, isClub, accountGate } = useAuth();
  const posAccess = isAuthenticated && POS_ENABLED && (isOwner || posAllowed);
  // A STAFF member sees only the POS tabs their permissions allow, and never
  // the ledger: every other path sends them to their first tab (or to their
  // account page, when they hold no tab at all).
  const tabs = usePosTabs();
  const staffHome = firstPosTab(tabs) ?? '/pos/account';
  // «دفتر النادي» (Phase 43): a club account opens the club section; the
  // grocery book stays closed to it (Settings is shared).
  const home = staff ? staffHome : isClub ? '/club' : '/home';
  const ledger = (page: React.ReactNode) =>
    !isAuthenticated ? <Redirect to="/welcome" /> : staff ? <Redirect to={staffHome} />
      : isClub ? <Redirect to="/club" /> : page;
  const club = (page: React.ReactNode) =>
    !isAuthenticated ? <Redirect to="/welcome" /> : isClub ? page : <Redirect to={home} />;
  const account = (page: React.ReactNode) =>
    !isAuthenticated ? <Redirect to="/welcome" /> : staff ? <Redirect to={staffHome} /> : page;
  const pos = (path: string, page: React.ReactNode) =>
    !posAccess ? <Redirect to={isAuthenticated ? '/home' : '/welcome'} />
      : !tabs.some((t) => t.path === path) ? <Redirect to={staff ? staffHome : '/pos/today'} /> : page;
  // Phase 48: a new account sees only the lock until verified + activated.
  if (isAuthenticated && accountGate !== 'open') return <AccountLock />;
  return (
    // Remount the whole router when signing in or out. IonRouterOutlet keeps a
    // STACK of the pages it has shown; flipping these routes between a page and
    // a <Redirect> leaves the old entry in that stack with nothing to render,
    // which is the blank screen the owner saw after login and logout (a back
    // press rebuilt the stack and the page appeared). A fresh router starts
    // with an empty stack, so the first page it shows is the right one.
    // The account type is part of the key too: the Watcher can switch it while
    // the app is open, and the stack must restart in the other section.
    <IonReactRouter key={!isAuthenticated ? 'out' : isClub ? 'club' : 'in'}>
      <HardwareBack />
      <IonRouterOutlet>
        <Route exact path="/welcome">
          {isAuthenticated ? <Redirect to={home} /> : <Welcome />}
        </Route>
        <Route exact path="/login">
          {isAuthenticated ? <Redirect to={home} /> : <Login />}
        </Route>
        <Route exact path="/home">
          {ledger(<Home />)}
        </Route>
        <Route exact path="/customers/:id">
          {ledger(<CustomerDetail />)}
        </Route>
        {/* More specific paths come first — a bare /customers/:id would
            otherwise swallow both of these. */}
        <Route exact path="/customers/:id/items">
          {ledger(<Items />)}
        </Route>
        <Route exact path="/customers/:id/invoice">
          {ledger(<Invoice />)}
        </Route>
        <Route exact path="/pos/today">
          {pos('/pos/today', <TodayPage />)}
        </Route>
        <Route exact path="/pos/sell">
          {pos('/pos/sell', <SellPage />)}
        </Route>
        <Route exact path="/pos/history">
          {pos('/pos/history', <HistoryPage />)}
        </Route>
        <Route exact path="/pos/products">
          {pos('/pos/products', <ProductsPage />)}
        </Route>
        <Route exact path="/pos/staff">
          {pos('/pos/staff', <StaffPage />)}
        </Route>
        <Route exact path="/pos/staff/:id/report">
          {pos('/pos/staff', <StaffReportPage />)}
        </Route>
        <Route exact path="/pos/chat">
          {pos('/pos/chat', <ChatPage />)}
        </Route>
        <Route exact path="/pos/chat/:id">
          {staff ? <Redirect to="/pos/chat" /> : pos('/pos/chat', <ChatThreadPage />)}
        </Route>
        <Route exact path="/pos/notes">
          {pos('/pos/notes', <NotesPage />)}
        </Route>
        <Route exact path="/pos/account">
          {staff ? <StaffAccountPage /> : <Redirect to={isAuthenticated ? '/home' : '/welcome'} />}
        </Route>
        <Route exact path="/pos">
          <Redirect to={staff ? staffHome : '/pos/today'} />
        </Route>
        <Route exact path="/settings">
          {account(<Settings />)}
        </Route>
        <Route exact path="/club">
          {club(<ClubHome />)}
        </Route>
        <Route exact path="/club/packages">
          {club(<ClubPackages />)}
        </Route>
        <Route exact path="/club/members/:id">
          {club(<ClubMember />)}
        </Route>
        {/* «العُهد» (Phase 50): part of the grocery book, so the same guard. */}
        <Route exact path="/ohda">
          {ledger(<OhdaHome />)}
        </Route>
        <Route exact path="/ohda/trustee/:id">
          {ledger(<OhdaTrustee />)}
        </Route>
        <Route exact path="/ohda/person/:id">
          {ledger(<OhdaPerson />)}
        </Route>
        <Route exact path="/ohda/report">
          {ledger(<OhdaReport />)}
        </Route>
        <Route exact path="/ohda/report/:id">
          {ledger(<OhdaReport />)}
        </Route>
        {/* The owner's own notebook — no other account can reach it. */}
        <Route exact path="/notebook">
          {isOwner ? <UpdatesNotebook /> : <Redirect to={home} />}
        </Route>
        <Route exact path="/">
          <Redirect to={isAuthenticated ? home : '/welcome'} />
        </Route>
      </IonRouterOutlet>
    </IonReactRouter>
  );
};

const App: React.FC = () => (
  <IonApp>
    <AppearanceProvider>
      <AuthProvider>
        <AutoSync />
        <PosAutoSync />
        <DriveDailyBackup />
        <UpdateBar />
        <Routes />
        <SyncConsentPrompt />
        <DeviceUserPrompt />
        <VerifyPhoneModal />
        <ActivatedToast />
        <BrandIntro />
        <ClubIntro />
        <AppTour />
        <BiometricGate />
        <SplashIntro />
      </AuthProvider>
    </AppearanceProvider>
  </IonApp>
);

export default App;
