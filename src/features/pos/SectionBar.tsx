import { useEffect, useState } from 'react';
import { IonToolbar } from '@ionic/react';
import IconButton from './IconButton';
import { useLocation } from 'react-router-dom';
import { POS_ENABLED } from '../../config';
import { useAuth } from '../../lib/auth';
import { getOhdaPrefs, OHDA_CHANGED_EVENT } from '../ohda/prefs';
import { onSyncComplete } from '../../data/sync';

/** «العُهد» (Phase 50) is on for this account — a synced setting, switched in
 *  Settings. Re-read when it is switched here or arrives from the other phone. */
export function useOhdaEnabled(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => { void getOhdaPrefs().then((p) => setOn(p.enabled)).catch(() => {}); };
    read();
    window.addEventListener(OHDA_CHANGED_EVENT, read);
    const off = onSyncComplete(read);
    return () => { window.removeEventListener(OHDA_CHANGED_EVENT, read); off(); };
  }, []);
  return on;
}

/** Who may use the point-of-sale section: the owner, and any account he
 *  switched it on for in the Watcher — and only in a build that ships it. */
export function usePosAccess(): boolean {
  const { isOwner, posAllowed } = useAuth();
  return POS_ENABLED && (isOwner || posAllowed);
}

// (A staff member has no ledger, so this bar is never shown to one — see PosFooter.)

/**
 * The switch between the app's sections — «الديون», «نقطة البيع» and «العُهد».
 * Shown at the bottom of each section's main screen, and ONLY to an account
 * with a second section; everyone else sees no bar and the app is exactly as
 * it was.
 */
const SectionBar: React.FC = () => {
  const posAllowed = usePosAccess();
  const ohdaOn = useOhdaEnabled();
  const { staff, isClub, ohdaAllowed } = useAuth();
  const { pathname } = useLocation();
  const ohda = ohdaOn && ohdaAllowed && !isClub;
  if (staff || (!posAllowed && !ohda)) return null;
  const inPos = pathname.startsWith('/pos');
  const inOhda = pathname.startsWith('/ohda');
  return (
    <IonToolbar>
      <div style={{ display: 'flex' }}>
        <IconButton name="debts" style={{ flex: 1 }} active={!inPos && !inOhda} routerLink="/home" />
        {posAllowed && <IconButton name="pos" style={{ flex: 1 }} active={inPos} routerLink="/pos/today" />}
        {ohda && <IconButton name="ohda" style={{ flex: 1 }} active={inOhda} routerLink="/ohda" />}
      </div>
    </IonToolbar>
  );
};

export default SectionBar;
