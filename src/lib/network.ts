import { Capacitor, registerPlugin } from '@capacitor/core';

// Does the phone KNOW it has no network (airplane mode, no signal)? Then a
// request is pointless and «لا يوجد اتصال» can be said at once. «Online» proves
// nothing (Wi-Fi without internet), so only the `true` answer here is a fact.

const NetworkState = registerPlugin<{ get(): Promise<{ online: boolean }> }>('NetworkState');

export async function phoneOffline(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  // Android: a VPN keeps navigator.onLine true in airplane mode (NetworkStatePlugin.java).
  if (Capacitor.getPlatform() !== 'android' || !Capacitor.isPluginAvailable('NetworkState')) return false;
  try {
    return !(await NetworkState.get()).online;
  } catch {
    return false;
  }
}
