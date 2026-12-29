import { ApiError } from './api';
import { PRIVACY_URL } from '../config';
import { phoneOffline } from './network';

// Whose fault is a failed request: the phone's connection, or our server?
// «لا يوجد اتصال» while the server is down sent the shopkeeper to restart his
// Wi-Fi for nothing.

const PROBE_TIMEOUT_MS = 5000;

/** Our own public page on GitHub Pages: a different machine from the server, so
 *  it answers when the server does not. Nothing is sent but the request itself,
 *  and only after a request to the server has already failed. */
export async function internetReachable(): Promise<boolean> {
  if (await phoneOffline()) return false;
  try {
    await Promise.race([
      // no-cors: only WHETHER it answers matters, not what.
      fetch(PRIVACY_URL, { method: 'HEAD', mode: 'no-cors', cache: 'no-store' }),
      new Promise((_, reject) => { setTimeout(() => reject(new Error('timeout')), PROBE_TIMEOUT_MS); }),
    ]);
    return true;
  } catch {
    return false;
  }
}

/** True when the internet works and our server does not. */
export async function isServerDown(err: unknown, reachable = internetReachable): Promise<boolean> {
  if (!(err instanceof ApiError)) return false;
  // 502/504: nginx answered and the API behind it did not. 503: the API
  // answered, and its database did not (server/src/health.ts).
  if ([502, 503, 504].includes(err.status)) return true;
  return err.status === 0 && await reachable();
}

/** The sentence for a request that never reached a working server — ours or the
 *  phone's fault — or null when the server did answer and the page should say why. */
export async function connectionProblem(err: unknown, reachable = internetReachable): Promise<string | null> {
  if (await isServerDown(err, reachable)) return 'العطل من خادمنا وليس من إنترنتك. حاول بعد قليل.';
  return err instanceof ApiError && err.status === 0 ? 'لا يوجد اتصال بالإنترنت.' : null;
}
