import { useEffect, useState } from 'react';
import { IonItem, IonList, IonNote, IonText, IonToggle } from '@ionic/react';
import { runSync } from '../../data/sync';
import { getOhdaPrefs, setOhdaPref, type OhdaPrefs } from './prefs';

/** «العُهد» in Settings (Phase 50): show the section, and tell senders. */
const OhdaSettings: React.FC = () => {
  const [prefs, setPrefs] = useState<OhdaPrefs | null>(null);
  useEffect(() => { void getOhdaPrefs().then(setPrefs); }, []);
  if (!prefs) return null;

  const toggle = async (key: keyof OhdaPrefs, on: boolean) => {
    setPrefs({ ...prefs, [key]: on });
    await setOhdaPref(key, on);
    void runSync(); // a synced setting: the other phone follows
  };

  return (
    <>
      <h2 className="settings-section">العُهد</h2>
      <IonList>
        <IonItem>
          <IonToggle checked={prefs.enabled} onIonChange={(e) => void toggle('enabled', e.detail.checked)}>
            قسم العُهد
          </IonToggle>
        </IonItem>
        {prefs.enabled && (
          <IonItem>
            <IonToggle checked={prefs.notify} onIonChange={(e) => void toggle('notify', e.detail.checked)}>
              إشعارات العُهد
            </IonToggle>
          </IonItem>
        )}
      </IonList>
      <IonNote color="medium" className="ion-padding-start">
        <IonText>
          أموال يتركها أصحابها عندك لتصرفها على من يسمّونهم. يظهر القسم في الشريط السفلي عند تفعيله. عند إيقاف «إشعارات العُهد» تُسجَّل الحركات دون إشعار لأحد.
        </IonText>
      </IonNote>
    </>
  );
};

export default OhdaSettings;
