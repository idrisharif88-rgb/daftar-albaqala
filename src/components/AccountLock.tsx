import { useEffect, useState } from 'react';
import {
  IonButton, IonContent, IonHeader, IonIcon, IonInput, IonItem, IonNote, IonSpinner, IonText,
  IonTitle, IonToolbar, useIonToast,
} from '@ionic/react';
import { logoWhatsapp, shieldCheckmarkOutline, timeOutline } from 'ionicons/icons';
import { useAuth } from '../lib/auth';
import { ApiError } from '../lib/api';
import { connectionProblem } from '../lib/serverDown';
import { toLatinDigits } from '../lib/digits';
import { openWhatsApp } from '../lib/notify';
import { OWNER_PHONE } from '../config';
import { FLAVOR } from '../flavors';
import { getPhone } from '../lib/storage';

// Phase 48 (owner's decision, 2026-12-03 — replaces «the book works before
// verification» of 2026-11-20): a NEW account cannot open the book until
//   1. its number is confirmed with the code the developer sends by WhatsApp —
//      so the number really is the user's, not someone else's;
//   2. the developer activates it from the Watcher.
// The developer's tap reaches the phone on the live line and the book opens.
// Accounts from before this were all verified + activated (022/023): unchanged.

function codeError(err: unknown): string {
  if (!(err instanceof ApiError)) return 'حدث خطأ غير متوقع. حاول مجدداً.';
  const body = (err.body ?? {}) as { attempts_left?: number };
  switch (err.status) {
    case 400:
      return typeof body.attempts_left === 'number'
        ? `الرمز غير صحيح. المحاولات المتبقية: ${body.attempts_left}`
        : 'الرمز غير صحيح.';
    case 410: return 'انتهت صلاحية الرمز. تواصل معنا لرمز جديد.';
    case 404: return 'لم يُرسل إليك رمز بعد. تواصل معنا.';
    default: return 'تعذّر التحقق. حاول مجدداً.';
  }
}

const AccountLock: React.FC = () => {
  const { accountGate, verifyPhone, refreshAccess, logout, user } = useAuth();
  const myPhone = user?.phone ?? getPhone();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [presentToast] = useIonToast();
  const verify = accountGate === 'verify';

  // Waiting for the developer: ask again whenever the screen comes back
  // (the live line + the minute timer in AuthProvider do the rest).
  useEffect(() => { void refreshAccess(); }, [refreshAccess]);

  const submit = async () => {
    if (code.length !== 6 || busy) return;
    setBusy(true); setError(null);
    try {
      await verifyPhone(code);
      await refreshAccess();
    } catch (err) {
      setError(await connectionProblem(err) ?? codeError(err));
    } finally {
      setBusy(false);
    }
  };

  const contact = async () => {
    const who = myPhone ? ` (${myPhone})` : '';
    const msg = verify
      ? `مرحباً، سجّلت في ${FLAVOR.appName}${who} وأحتاج رمز التحقق.`
      : `مرحباً، أكّدت رقمي في ${FLAVOR.appName}${who} وأنتظر تفعيل الحساب.`;
    if (!(await openWhatsApp(OWNER_PHONE, msg))) {
      void presentToast({ message: 'تعذّر فتح واتساب على هذا الهاتف', duration: 2200, color: 'danger' });
    }
  };

  return (
    <div className="ion-page">
      <IonHeader>
        <IonToolbar><IonTitle>{FLAVOR.appName}</IonTitle></IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <div className="verify-phone account-lock">
          <div className="account-lock__steps">
            <b className={verify ? 'on' : 'ok'}>{verify ? '1' : '✓'}</b> تأكيد الرقم ←
            <b className={verify ? '' : 'on'}>2</b> التفعيل
          </div>

          {verify ? (
            <>
              <IonIcon icon={shieldCheckmarkOutline} className="verify-phone__icon" aria-hidden="true" />
              <h2>أكّد رقم هاتفك</h2>
              <IonText color="medium">
                <p>سنرسل رمزاً من 6 أرقام عبر واتساب إلى رقمك{myPhone ? <> <b className="ltr">{myPhone}</b></> : null}.</p>
              </IonText>
              <IonItem lines="none" className="verify-phone__field">
                <IonInput
                  aria-label="رمز التحقق" value={code} inputmode="numeric" autocomplete="one-time-code"
                  maxlength={6} placeholder="------" className="verify-phone__input"
                  onIonInput={(e) => setCode(toLatinDigits(e.detail.value ?? '').replace(/\D/g, '').slice(0, 6))}
                  onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }}
                />
              </IonItem>
              {error && <IonNote color="danger" className="verify-phone__error">{error}</IonNote>}
              <IonButton expand="block" disabled={code.length !== 6 || busy} onClick={() => void submit()}>
                {busy ? <IonSpinner name="dots" /> : 'تأكيد'}
              </IonButton>
            </>
          ) : (
            <>
              <IonIcon icon={timeOutline} className="verify-phone__icon account-lock__wait" aria-hidden="true" />
              <h2>بانتظار تفعيل حسابك</h2>
              <IonText color="medium">
                <p>✓ تم تأكيد رقمك.<br />سيُفتح الدفتر تلقائياً فور التفعيل.</p>
              </IonText>
              <IonSpinner name="crescent" color="warning" />
            </>
          )}

          <IonButton expand="block" fill="outline" color="success" onClick={() => void contact()}>
            <IonIcon slot="start" icon={logoWhatsapp} />
            {verify ? 'لم يصلني الرمز؟ تواصل معنا' : 'تواصل معنا'}
          </IonButton>
          <IonButton expand="block" fill="clear" color="medium" onClick={logout}>تسجيل الخروج</IonButton>
        </div>
      </IonContent>
    </div>
  );
};

/** «تم تفعيل حسابك» the moment the lock opens (the developer's tap). */
export const ActivatedToast: React.FC = () => {
  const { justActivated } = useAuth();
  const [presentToast] = useIonToast();
  useEffect(() => {
    if (justActivated) void presentToast({ message: '✅ تم تفعيل حسابك — أهلاً بك', duration: 3000, position: 'top', color: 'success' });
  }, [justActivated, presentToast]);
  return null;
};

export default AccountLock;
