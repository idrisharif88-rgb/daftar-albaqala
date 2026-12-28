import { useEffect, useState } from 'react';
import {
  IonButton, IonContent, IonIcon, IonInput, IonInputPasswordToggle, IonItem, IonLabel, IonModal,
  IonNote, IonSpinner, IonText,
} from '@ionic/react';
import { keyOutline } from 'ionicons/icons';
import { useAuth } from '../lib/auth';
import { ApiError, forgotPassword } from '../lib/api';
import { connectionProblem } from '../lib/serverDown';
import { phoneInput, toLatinDigits } from '../lib/digits';
import { validPassword, PASSWORD_HINT } from '../lib/password';

// «نسيت كلمة المرور» (Phase 47, migration 029). Two steps:
//   1. the phone → «اطلب الرمز»: the developer's Watcher shows 🔑 at once, and
//      he sends a 6-digit code by WhatsApp;
//   2. the code + a NEW password of the user's own → signed in.
// The developer never sees the password.

function arabicError(err: unknown): string {
  if (!(err instanceof ApiError)) return 'حدث خطأ غير متوقع. حاول مجدداً.';
  const body = (err.body ?? {}) as { attempts_left?: number };
  switch (err.status) {
    case 400:
      if (err.message.startsWith('password')) return `كلمة المرور: ${PASSWORD_HINT}`;
      return typeof body.attempts_left === 'number'
        ? `الرمز غير صحيح. المحاولات المتبقية: ${body.attempts_left}`
        : 'الرمز غير صحيح.';
    case 410: return 'انتهت صلاحية الرمز. اطلب رمزاً جديداً.';
    case 404: return 'لم يُرسل إليك رمز بعد. اطلب الرمز أولاً.';
    case 403: return 'تم تغيير كلمة المرور، لكن هذا الحساب موقوف. تواصل مع المالك.';
    default: return 'تعذّر تغيير كلمة المرور. حاول مجدداً.';
  }
}

interface Props {
  open: boolean;
  /** The number already typed on the login screen, if any. */
  phone: string;
  onClose: () => void;
}

const ForgotPassword: React.FC<Props> = ({ open, phone: startPhone, onClose }) => {
  const { resetPassword } = useAuth();
  const [step, setStep] = useState<'ask' | 'reset'>('ask');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('ask'); setPhone(startPhone); setCode(''); setPassword(''); setAgain(''); setError(null);
  }, [open, startPhone]);

  const ask = async () => {
    if (!phone.trim()) { setError('أدخل رقم الهاتف'); return; }
    setBusy(true); setError(null);
    try {
      await forgotPassword(phone.trim());
      setStep('reset');
    } catch (err) {
      setError(await connectionProblem(err) ?? arabicError(err));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (code.length !== 6) { setError('أدخل الرمز المكوّن من 6 أرقام'); return; }
    if (!validPassword(password)) { setError(`كلمة المرور: ${PASSWORD_HINT}`); return; }
    if (password !== again) { setError('كلمتا المرور غير متطابقتين.'); return; }
    setBusy(true); setError(null);
    try {
      await resetPassword(phone.trim(), code, password);
      onClose(); // signed in: App.tsx routes onward
    } catch (err) {
      setError(await connectionProblem(err) ?? arabicError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <IonModal isOpen={open} onDidDismiss={onClose} initialBreakpoint={0.9} breakpoints={[0, 0.9, 1]}>
      <IonContent className="ion-padding">
        <div className="verify-phone">
          <IonIcon icon={keyOutline} className="verify-phone__icon" aria-hidden="true" />
          <h2>نسيت كلمة المرور</h2>

          {step === 'ask' ? (
            <>
              <IonText color="medium">
                <p>1️⃣ اطلب الرمز ← 2️⃣ يصلك على واتساب ← 3️⃣ اختر كلمة مرور جديدة</p>
              </IonText>
              <IonItem>
                <IonLabel position="stacked">رقم الهاتف</IonLabel>
                <IonInput
                  type="tel" inputmode="tel" value={phone} placeholder="7XXXXXXXX"
                  onIonInput={(e) => setPhone(phoneInput(e.detail.value ?? ''))}
                />
              </IonItem>
              {error && <IonNote color="danger" className="verify-phone__error">{error}</IonNote>}
              <IonButton expand="block" className="ion-margin-top" disabled={busy} onClick={() => void ask()}>
                {busy ? <IonSpinner name="dots" /> : 'اطلب الرمز'}
              </IonButton>
              <IonButton expand="block" fill="clear" disabled={busy || !phone.trim()} onClick={() => { setError(null); setStep('reset'); }}>
                لديّ رمز بالفعل
              </IonButton>
            </>
          ) : (
            <>
              <IonText color="medium">
                <p>✅ وصلنا طلبك. سيصلك الرمز على واتساب قريباً.</p>
              </IonText>
              <IonItem>
                <IonLabel position="stacked">الرمز (6 أرقام)</IonLabel>
                <IonInput
                  value={code} inputmode="numeric" autocomplete="one-time-code" maxlength={6} placeholder="------"
                  className="verify-phone__input"
                  onIonInput={(e) => setCode(toLatinDigits(e.detail.value ?? '').replace(/\D/g, '').slice(0, 6))}
                />
              </IonItem>
              <IonItem>
                <IonLabel position="stacked">كلمة المرور الجديدة</IonLabel>
                <IonInput type="password" value={password} onIonInput={(e) => setPassword(e.detail.value ?? '')}>
                  <IonInputPasswordToggle slot="end" />
                </IonInput>
                <IonNote slot="helper">{PASSWORD_HINT}</IonNote>
              </IonItem>
              <IonItem>
                <IonLabel position="stacked">أعد كتابتها</IonLabel>
                <IonInput type="password" value={again} onIonInput={(e) => setAgain(e.detail.value ?? '')}>
                  <IonInputPasswordToggle slot="end" />
                </IonInput>
              </IonItem>
              {error && <IonNote color="danger" className="verify-phone__error">{error}</IonNote>}
              <IonButton expand="block" className="ion-margin-top" disabled={busy} onClick={() => void save()}>
                {busy ? <IonSpinner name="dots" /> : 'حفظ والدخول'}
              </IonButton>
              <IonButton expand="block" fill="clear" color="medium" disabled={busy} onClick={() => void ask()}>
                لم يصلني الرمز — اطلبه مجدداً
              </IonButton>
            </>
          )}
          <IonText color="medium"><p className="verify-phone__hint">🔒 لا تشارك الرمز ولا كلمة المرور مع أحد.</p></IonText>
        </div>
      </IonContent>
    </IonModal>
  );
};

export default ForgotPassword;
