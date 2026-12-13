import { getManyMeta, setMeta } from '../../data/meta';

// «العُهد» switches (Phase 50) — synced account settings (settingsSync.ts and
// the server's SYNCABLE_SETTING_KEYS), so both of the owner's phones agree.
//   ohda_enabled         the section shows in the bottom bar (default off)
//   ohda_notify_trustee  «إشعارات العُهد»: notices go out at all — to the sender, the
//                        receiver and the tenant (default on; off = nobody is told)

export const OHDA_CHANGED_EVENT = 'daftar:ohda-prefs';

export interface OhdaPrefs { enabled: boolean; notify: boolean }

export async function getOhdaPrefs(): Promise<OhdaPrefs> {
  const m = await getManyMeta(['ohda_enabled', 'ohda_notify_trustee']);
  return { enabled: m.ohda_enabled === '1', notify: m.ohda_notify_trustee !== '0' };
}

export async function setOhdaPref(key: keyof OhdaPrefs, on: boolean): Promise<void> {
  await setMeta(key === 'enabled' ? 'ohda_enabled' : 'ohda_notify_trustee', on ? '1' : '0');
  window.dispatchEvent(new Event(OHDA_CHANGED_EVENT));
}
