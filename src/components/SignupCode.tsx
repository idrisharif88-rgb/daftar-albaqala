import { useState } from 'react';
import { IonButton, IonIcon, IonInput, IonItem, IonNote, IonSpinner, IonText, useIonToast } from '@ionic/react';
import { logoWhatsapp, shieldCheckmarkOutline } from 'ionicons/icons';
import { useAuth } from '../lib/auth';
import { ApiError } from '../lib/api';
import { connectionProblem } from '../lib/serverDown';
import { toLatinDigits } from '../lib/digits';
import { openWhatsApp } from '../lib/notify';
import { OWNER_PHONE } from '../config';
import { FLAVOR } from '../flavors';

// Sign-up, step 2 (security pass, 2026-12-08). The server answered the same
// for a new number and a taken one, so a stranger can't learn who has an
// account. The developer sends the real owner of the number a 6-digit code
// by WhatsApp; it signs in here with the password just typed. The account
// then waits for activation behind AccountLock, as before.

function codeError(err: unknown): string {
  if (!(err instanceof ApiError)) return 'حدث خطأ غير متوقع. حاول مجدداً.';
  if (err.status === 403) return 'هذا الحساب موقوف. تواصل مع المالك.';
  // One answer for every failure (wrong / expired code, a number already in use…).
  return 'الرمز غير صحيح أو انتهت صلاحيته. إن كان لديك حساب بهذا الرقم فسجّل الدخول.';
}

interface Props {
  phone: string;
  password: string;
  /** Back to the form (wrong number typed). */
  onBack: () => void;
}

const SignupCode: React.FC<Props> = ({ phone, password, onBack }) => {
  const { confirmRegister } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [presentToast] = useIonToast();

  const submit = async () => {
    if (code.length !== 6 || busy) return;
    setBusy(true); setError(null);
    try {
      await confirmRegister(phone, password, code);
      // Signed in: App.tsx routes on (AccountLock until activated).
    } catch (err) {
      setError(await connectionProblem(err) ?? codeError(err));
    } finally {
      setBusy(false);
    }
  };

  const contact = async () => {
    const msg = `مرحباً، سجّلت في ${FLAVOR.appName} (${phone}) وأحتاج رمز التحقق.`;
    if (!(await openWhatsApp(OWNER_PHONE, msg))) {
      void presentToast({ message: 'تعذّر فتح واتساب على هذا الهاتف', duration: 2200, color: 'danger' });
    }
  };

  return (
    <div className="verify-phone">
      <IonIcon icon={shieldCheckmarkOutline} className="verify-phone__icon" aria-hidden="true" />
      <h2>أكّد رقم هاتفك</h2>
      <IonText color="medium">
        <p>سيصلك رمز من 6 أرقام عبر واتساب على <b className="ltr">{phone}</b>.</p>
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
      <IonButton expand="block" fill="outline" color="success" onClick={() => void contact()}>
        <IonIcon slot="start" icon={logoWhatsapp} />
        لم يصلني الرمز؟ تواصل معنا
      </IonButton>
      <IonButton expand="block" fill="clear" color="medium" disabled={busy} onClick={onBack}>
        رجوع — تعديل الرقم
      </IonButton>
    </div>
  );
};

export default SignupCode;
