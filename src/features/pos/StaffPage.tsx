import { useCallback, useRef, useState } from 'react';
import {
  IonContent, IonHeader, IonPage, IonTitle, IonToolbar, IonButtons, IonButton, IonList, IonItem,
  IonLabel, IonText, IonSpinner, IonModal, IonInput, IonInputPasswordToggle, IonNote, IonIcon,
  IonFab, IonFabButton, IonCheckbox, IonSelect, IonSelectOption, IonBadge, IonListHeader, IonToggle,
  useIonViewWillEnter, useIonToast, useIonRouter, useIonAlert,
} from '@ionic/react';
import { findContactByPhone } from '../../data/customers';
import { roleDef } from '../../data/roles';
import PosFooter from './PosFooter';
import { ICONS, ICON_LABELS } from './icons';
import { PosRefresher, RefreshButton, usePosRefresh } from './PosRefresh';
import {
  PERMISSIONS, PERMISSION_LABELS, ROLE_LABELS, ROLE_PRESETS, STAFF_ROLES, isPermission, isStaffRole,
  usePosPermissions, type Permission, type StaffRole,
} from './permissions';
import { useAuth } from '../../lib/auth';
import { ApiError, addStaff, clearManagerPin, listStaff, setManagerPin, updateStaff, type StaffMember } from '../../lib/api';
import { connectionProblem } from '../../lib/serverDown';
import { Share } from '@capacitor/share';
import { createOutline, shareSocialOutline } from 'ionicons/icons';
import { toLatinDigits } from '../../lib/digits';
import { PIN_LENGTH } from './managerPin';
import { phoneInput } from '../../lib/digits';
import { validPassword, PASSWORD_HINT } from '../../lib/password';

// «الموظفون» — the shop's staff. Shown to the owner once the developer has
// switched staff accounts on for his shop, and to a member holding
// «إدارة الموظفين». ONLINE ONLY: a login is created on the server, and there is
// nothing to keep offline about it.
//
// A role is a PRESET: picking one ticks its permissions, and each tick can then
// be changed. The server enforces all of it — including that a member who
// manages staff can hand out only what they hold, and cannot change themselves
// or anyone holding more. The form mirrors those rules so it does not offer
// what would be refused.

/** The server's English refusals, said in Arabic. */
function arabicError(err: unknown): string {
  if (!(err instanceof ApiError)) return 'حدث خطأ غير متوقع';
  const m = err.message;
  if (m.includes('phone already in use')) return 'هذا الرقم مستخدم لحساب آخر.';
  if (m.includes('phone must be')) return 'رقم الهاتف غير صحيح.';
  if (m.includes('password must be')) return `كلمة المرور: ${PASSWORD_HINT}`;
  if (m.includes('name is required')) return 'الاسم مطلوب.';
  if (m.includes('cannot grant')) return 'لا يمكنك منح صلاحية لا تملكها.';
  if (m.includes('cannot change your own')) return 'لا يمكنك تعديل حسابك بنفسك.';
  if (m.includes('cannot change a member')) return 'هذا الموظف يملك صلاحيات لا تملكها.';
  if (m.includes('too easy')) return 'الرمز سهل التخمين. اختر 6 أرقام غير متكررة وغير متسلسلة، وليست من رقم هاتفك.';
  if (m.includes('pin must be')) return 'الرمز 6 أرقام.';
  if (m.includes('not enabled')) return 'حسابات الموظفين غير مفعّلة لهذا المتجر.';
  if (err.status === 402) return 'المزامنة مع الخادم متوقفة لهذا الحساب.';
  return m;
}

const StaffPage: React.FC = () => {
  const { staff: me } = useAuth();
  const can = usePosPermissions();
  const [list, setList] = useState<StaffMember[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The developer lets this owner see the report per member (Watcher switch).
  const [reportOn, setReportOn] = useState(false);
  // «رمز المدير» — what a staff member types to undo a sale (owner sets it).
  const [pinSet, setPinSet] = useState(false);
  const modal = useRef<HTMLIonModalElement>(null);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<StaffRole>('cashier');
  const [perms, setPerms] = useState<Set<Permission>>(new Set(ROLE_PRESETS.cashier));
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [presentToast] = useIonToast();
  const [presentAlert] = useIonAlert();
  /** Set (or change) the code. `share` = hand it on right after saving — the
   *  only moment it can be shared: the server keeps a hash, not the code. */
  const changePin = (share = false) => {
    void presentAlert({
      header: share ? 'مشاركة رمز المدير' : 'رمز المدير',
      message: '6 أرقام، ليست متكررة ولا متسلسلة. يطلبه التطبيق من الموظف عند التراجع عن عملية بيع.',
      inputs: [{ name: 'pin', type: 'password', placeholder: '••••••', attributes: { inputmode: 'numeric', maxlength: PIN_LENGTH } }],
      buttons: [
        { text: 'إلغاء', role: 'cancel' },
        {
          text: 'حفظ',
          handler: (v: { pin?: string }) => {
            const pin = toLatinDigits(v.pin ?? '');
            if (!/^\d{6}$/.test(pin)) {
              void presentToast({ message: 'الرمز 6 أرقام.', duration: 2000, color: 'danger' });
              return false;
            }
            void setManagerPin(pin)
              .then(async () => {
                setPinSet(true);
                void presentToast({ message: 'تم حفظ رمز المدير', duration: 1500, color: 'success' });
                if (share) {
                  try { await Share.share({ text: `رمز المدير: ${pin}`, dialogTitle: 'مشاركة رمز المدير' }); } catch { /* cancelled */ }
                }
              })
              .catch(async (err: unknown) => { void presentToast({ message: await connectionProblem(err) ?? arabicError(err), duration: 2500, color: 'danger' }); });
            return true;
          },
        },
      ],
    });
  };

  const removePin = () => {
    void presentAlert({
      header: 'حذف رمز المدير',
      message: 'لن يستطيع الموظفون التراجع عن البيع حتى تضع رمزاً جديداً.',
      buttons: [
        { text: 'إلغاء', role: 'cancel' },
        {
          text: 'حذف', role: 'destructive',
          handler: () => {
            void clearManagerPin()
              .then(() => { setPinSet(false); void presentToast({ message: 'تم حذف رمز المدير', duration: 1500, color: 'medium' }); })
              .catch(async (err: unknown) => { void presentToast({ message: await connectionProblem(err) ?? arabicError(err), duration: 2500, color: 'danger' }); });
          },
        },
      ],
    });
  };

  const confirmContact = (name: string, role: string) => new Promise<boolean>((resolve) => {
    void presentAlert({
      header: 'رقم مسجّل في الدفتر',
      message: `هذا الرقم مسجّل في دفترك باسم «${name}» (${role}). متابعة؟`,
      backdropDismiss: false,
      buttons: [
        { text: 'إلغاء', role: 'cancel', handler: () => resolve(false) },
        { text: 'متابعة', handler: () => resolve(true) },
      ],
    });
  });
  const router = useIonRouter();

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await listStaff();
      setList(res.staff);
      setReportOn(res.report_enabled === true);
      setPinSet(res.manager_pin_set === true);
    } catch (err) {
      setLoadError(await connectionProblem(err) ?? arabicError(err));
    }
  }, []);
  useIonViewWillEnter(() => { void load(); });
  const pull = usePosRefresh(load);

  /** What this person may hand out: everything for the owner, their own set for a member. */
  const grantable = (p: Permission) => can(p);
  /** May this person change that member at all? (the server's rules, mirrored) */
  const editable = (m: StaffMember) =>
    !me || (m.id !== me.id && m.permissions.filter(isPermission).every(grantable));

  const open = (m: StaffMember | null) => {
    setEditing(m);
    setName(m?.name ?? '');
    setPhone(m?.phone ?? '');
    setPassword('');
    const r: StaffRole = m && isStaffRole(m.role) ? m.role : 'cashier';
    setRole(r);
    setPerms(new Set(m ? m.permissions.filter(isPermission) : ROLE_PRESETS[r].filter(grantable)));
    setDisabled(m?.disabled ?? false);
    setError(null);
    void modal.current?.present();
  };

  const pickRole = (r: StaffRole) => {
    setRole(r);
    setPerms(new Set(ROLE_PRESETS[r].filter(grantable)));
  };
  const toggle = (p: Permission, on: boolean) => {
    setPerms((cur) => {
      const next = new Set(cur);
      if (on) next.add(p); else next.delete(p);
      return next;
    });
  };

  const save = async () => {
    setError(null);
    if (!name.trim()) { setError('الاسم مطلوب.'); return; }
    if (!editing && !phone.trim()) { setError('رقم الهاتف مطلوب.'); return; }
    if ((!editing || password) && !validPassword(password)) { setError(`كلمة المرور: ${PASSWORD_HINT}`); return; }
    const permissions = PERMISSIONS.filter((p) => perms.has(p));
    // The same person already in the book (customer, partner, shop owner):
    // warn, and let the owner decide. Only on a new member — the phone of an
    // existing one does not change.
    if (!editing) {
      // Already one of this shop's staff: say so now, not after the warning.
      const tail = phone.replace(/\D/g, '').slice(-9);
      const member = (list ?? []).find((m) => m.phone.replace(/\D/g, '').slice(-9) === tail);
      if (member) {
        void presentAlert({ header: 'رقم مستخدم', message: `هذا الرقم مسجّل لموظف آخر: «${member.name}».`, buttons: ['حسناً'] });
        return;
      }
      const contact = await findContactByPhone(phone).catch(() => null);
      if (contact && !(await confirmContact(contact.name, roleDef(contact.role).labelAr))) return;
    }
    setSaving(true);
    try {
      if (editing) {
        await updateStaff(editing.id, {
          name: name.trim(), role, permissions,
          ...(password ? { password } : {}),
          ...(disabled !== editing.disabled ? { disabled } : {}),
        });
      } else {
        await addStaff({ name: name.trim(), phone: phone.trim(), role, password, permissions });
      }
      await modal.current?.dismiss();
      await presentToast({ message: editing ? 'تم الحفظ' : 'تمت إضافة الموظف', duration: 1500, color: 'success' });
      await load();
    } catch (err) {
      // Shown as a message box too: a line at the foot of a long form is easy to miss.
      const message = await connectionProblem(err) ?? arabicError(err);
      setError(message);
      void presentAlert({ header: 'تعذّر الحفظ', message, buttons: ['حسناً'] });
    } finally {
      setSaving(false);
    }
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>الموظفون</IonTitle>
          <IonButtons slot="end"><RefreshButton busy={pull.busy} onClick={() => { void pull.run(); }} /></IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <PosRefresher onRefresh={pull.run} />
        {loadError ? (
          <IonText color="danger"><p className="ion-text-center ion-padding">{loadError}</p></IonText>
        ) : list === null ? (
          <div className="ion-text-center ion-padding"><IonSpinner name="crescent" /></div>
        ) : list.length === 0 ? (
          <IonText color="medium">
            <p className="ion-text-center ion-padding">لا يوجد موظفون بعد. اضغط ➕ لإضافة أول موظف.</p>
          </IonText>
        ) : (
          <IonList>
            {!me && (
              <IonItem>
                <IonLabel>
                  <h2 style={{ fontWeight: 700 }}>رمز المدير</h2>
                  <p>
                    <IonBadge color={pinSet ? 'success' : 'medium'}>{pinSet ? 'محدّد' : 'غير محدّد'}</IonBadge>
                  </p>
                </IonLabel>
                <IonButton slot="end" fill="clear" aria-label={pinSet ? 'تعديل الرمز' : 'تحديد الرمز'} onClick={() => changePin()}>
                  <IonIcon slot="icon-only" icon={createOutline} />
                </IonButton>
                <IonButton slot="end" fill="clear" aria-label="مشاركة الرمز" onClick={() => changePin(true)}>
                  <IonIcon slot="icon-only" icon={shareSocialOutline} />
                </IonButton>
                {pinSet && (
                  <IonButton slot="end" fill="clear" color="danger" aria-label="حذف الرمز" onClick={removePin}>
                    <IonIcon slot="icon-only" icon={ICONS.trash} />
                  </IonButton>
                )}
              </IonItem>
            )}
            {list.map((m) => (
              <IonItem key={m.id} button={editable(m)} detail={editable(m)} onClick={() => { if (editable(m)) open(m); }}>
                <IonLabel>
                  <h2 style={{ fontWeight: 700 }}>{m.name}</h2>
                  <p>
                    {isStaffRole(m.role) ? ROLE_LABELS[m.role] : m.role} · <span dir="ltr">{m.phone}</span>
                  </p>
                </IonLabel>
                {m.disabled && <IonBadge slot="end" color="medium">موقوف</IonBadge>}
                {m.locked && <IonBadge slot="end" color="danger">مقفل</IonBadge>}
                {/* The owner's report on this member — owner only. */}
                {!me && reportOn && (
                  <IonButton
                    slot="end" fill="clear" aria-label={ICON_LABELS.report}
                    onClick={(e) => { e.stopPropagation(); router.push(`/pos/staff/${m.id}/report`); }}
                  >
                    <IonIcon slot="icon-only" icon={ICONS.report} />
                  </IonButton>
                )}
              </IonItem>
            ))}
          </IonList>
        )}

        <IonFab slot="fixed" vertical="bottom" horizontal="start">
          <IonFabButton aria-label="إضافة موظف" onClick={() => open(null)}>
            <IonIcon icon={ICONS.add} />
          </IonFabButton>
        </IonFab>

        <IonModal ref={modal}>
          <IonHeader>
            <IonToolbar>
              <IonTitle>{editing ? 'تعديل موظف' : 'موظف جديد'}</IonTitle>
              <IonButtons slot="end">
                <IonButton onClick={() => modal.current?.dismiss()}>إلغاء</IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent className="ion-padding">
            <IonItem>
              <IonLabel position="stacked">الاسم</IonLabel>
              <IonInput value={name} maxlength={100} onIonInput={(e) => setName(e.detail.value ?? '')} />
            </IonItem>
            <IonItem>
              <IonLabel position="stacked">رقم الهاتف (للدخول)</IonLabel>
              <IonInput
                type="tel" inputmode="tel" value={phone} disabled={!!editing} placeholder="7XXXXXXXX"
                onIonInput={(e) => setPhone(phoneInput(e.detail.value ?? ''))}
              />
            </IonItem>
            <IonItem>
              <IonLabel position="stacked">{editing ? 'كلمة مرور جديدة (اتركها فارغة للإبقاء)' : 'كلمة المرور'}</IonLabel>
              <IonInput type="password" value={password} maxlength={128} onIonInput={(e) => setPassword(e.detail.value ?? '')}>
                <IonInputPasswordToggle slot="end" />
              </IonInput>
              <IonNote slot="helper">{PASSWORD_HINT}</IonNote>
            </IonItem>
            <IonItem>
              <IonSelect
                label="الدور" value={role} interface="popover"
                onIonChange={(e) => { if (isStaffRole(e.detail.value)) pickRole(e.detail.value); }}
              >
                {STAFF_ROLES.map((r) => (
                  <IonSelectOption key={r} value={r}>{ROLE_LABELS[r]}</IonSelectOption>
                ))}
              </IonSelect>
            </IonItem>

            <IonListHeader><IonLabel>الصلاحيات</IonLabel></IonListHeader>
            {PERMISSIONS.map((p) => (
              <IonItem key={p} lines="none">
                <IonCheckbox
                  checked={perms.has(p)} disabled={!grantable(p)} labelPlacement="end" justify="start"
                  onIonChange={(e) => toggle(p, e.detail.checked)}
                >
                  {PERMISSION_LABELS[p]}
                </IonCheckbox>
              </IonItem>
            ))}

            {editing && (
              <IonItem lines="none" className="ion-margin-top">
                <IonToggle checked={disabled} color="danger" onIonChange={(e) => setDisabled(e.detail.checked)}>
                  إيقاف هذا الموظف
                </IonToggle>
              </IonItem>
            )}

            {editing?.locked && (
              <IonText color="danger">
                <p style={{ fontSize: '.9rem' }}>
                  الحساب مقفل بسبب محاولات دخول خاطئة متكررة. ضع كلمة مرور جديدة لفتحه.
                </p>
              </IonText>
            )}
            {error && <IonNote color="danger" className="ion-padding-start"><IonText>{error}</IonText></IonNote>}

            <IonButton expand="block" onClick={() => { void save(); }} disabled={saving} className="ion-margin-top">
              {saving ? <IonSpinner name="crescent" /> : 'حفظ'}
            </IonButton>
            {editing && (
              <IonText color="medium">
                <p style={{ fontSize: '.85rem' }}>
                  تغيير الصلاحيات يسري فوراً. تغيير كلمة المرور أو الإيقاف يُخرج الموظف من حسابه.
                </p>
              </IonText>
            )}
          </IonContent>
        </IonModal>
      </IonContent>
      <PosFooter />
    </IonPage>
  );
};

export default StaffPage;
