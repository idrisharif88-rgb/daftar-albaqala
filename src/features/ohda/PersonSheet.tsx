import { useEffect, useState } from 'react';
import {
  IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonInput, IonItem, IonList, IonModal, IonNote,
  IonTitle, IonToolbar,
} from '@ionic/react';
import { personAddOutline } from 'ionicons/icons';
import { Capacitor } from '@capacitor/core';
import { pickContact } from '../../lib/contacts';
import { phoneInput } from '../../lib/digits';
import { runSync } from '../../data/sync';
import { createPerson, type OhdaRole } from './ohda';

const ROLE_TITLE: Record<OhdaRole, string> = {
  trustee: 'صاحب عهدة جديد', recipient: 'مستلم جديد', tenant: 'مستأجر جديد',
};

/** Add a sender / receiver / tenant. Resolves with the new id through onSaved. */
const PersonSheet: React.FC<{
  role: OhdaRole | null;
  onClose: () => void;
  onSaved: (id: string, name: string) => void;
}> = ({ role, onClose, onSaved }) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (role) { setName(''); setPhone(''); setError(null); } }, [role]);

  // Android's own picker; a browser (the iPhone web app) has none.
  const canPick = Capacitor.getPlatform() === 'android';
  const fromContacts = async () => {
    const picked = await pickContact().catch(() => null);
    if (!picked) return;
    if (picked.name) setName(picked.name);
    if (picked.phone) setPhone(phoneInput(picked.phone));
  };

  const save = async () => {
    if (!role || busy) return;
    setBusy(true);
    setError(null);
    try {
      const id = await createPerson(role, { name, phone });
      void runSync();
      onSaved(id, name.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر الحفظ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <IonModal isOpen={role !== null} onDidDismiss={onClose} className="club-sheet">
      <IonHeader>
        <IonToolbar>
          <IonTitle>{role ? ROLE_TITLE[role] : ''}</IonTitle>
          <IonButtons slot="end"><IonButton onClick={onClose}>إلغاء</IonButton></IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <IonList>
          <IonItem>
            <IonInput label="الاسم" labelPlacement="stacked" value={name}
              onIonInput={(e) => setName(e.detail.value ?? '')} />
          </IonItem>
          <IonItem>
            <IonInput label="رقم الهاتف" labelPlacement="stacked" type="tel" inputmode="tel" dir="ltr"
              placeholder="+254 7XX XXX XXX" value={phone}
              onIonInput={(e) => setPhone(phoneInput(e.detail.value ?? ''))} />
          </IonItem>
        </IonList>
        <IonNote color="medium" className="ohda-hint">
          رقم من خارج اليمن؟ اكتبه بمفتاح الدولة: ‎+254 كينيا، ‎+252 الصومال.
        </IonNote>
        {canPick && (
          <IonButton expand="block" fill="outline" className="club-btn-out" onClick={fromContacts}>
            <IonIcon slot="start" icon={personAddOutline} />
            جهات الاتصال
          </IonButton>
        )}
        {error && <IonNote color="danger" className="club-err">{error}</IonNote>}
        <IonButton expand="block" className="club-btn ion-margin-top" disabled={busy} onClick={save}>حفظ</IonButton>
      </IonContent>
    </IonModal>
  );
};

export default PersonSheet;
