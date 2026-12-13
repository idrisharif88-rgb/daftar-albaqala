import { useEffect } from 'react';
import { useIonToast } from '@ionic/react';
import { checkForUpdate, isUpdateReady, UPDATE_READY_EVENT, WEB_UPDATES } from '../lib/serviceWorker';
import { onSyncComplete } from '../data/sync';

/**
 * Web only: when a new version of the app is on the server, a bar at the
 * bottom offers it — one tap reloads. It waits for the tap so nothing being
 * typed is lost. Checked also after every sync. Nothing in the Android app.
 */
const UpdateBar: React.FC = () => {
  const [present] = useIonToast();
  useEffect(() => {
    if (!WEB_UPDATES) return undefined;
    const show = () => {
      void present({
        message: 'نسخة جديدة من التطبيق متاحة',
        position: 'bottom',
        color: 'success',
        buttons: [{ text: 'تحديث', handler: () => window.location.reload() }],
      });
    };
    if (isUpdateReady()) show();
    window.addEventListener(UPDATE_READY_EVENT, show);
    // The sync button also looks for a new version (quietly; the bar shows if one came).
    const off = onSyncComplete(() => { void checkForUpdate(); });
    return () => { window.removeEventListener(UPDATE_READY_EVENT, show); off(); };
  }, [present]);
  return null;
};

export default UpdateBar;
