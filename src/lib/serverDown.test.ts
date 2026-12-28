import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { connectionProblem, internetReachable, isServerDown } from './serverDown';

const err = (status: number) => new ApiError(status, 'x', null);
const yes = async () => true;
const no = async () => false;

afterEach(() => { vi.unstubAllGlobals(); });

describe('server down or phone offline', () => {
  it('no answer: the server is down only when the internet works', async () => {
    expect(await isServerDown(err(0), yes)).toBe(true);
    expect(await isServerDown(err(0), no)).toBe(false);
  });
  it('a gateway or database failure needs no probe', async () => {
    const probe = vi.fn(yes);
    for (const s of [502, 503, 504]) expect(await isServerDown(err(s), probe)).toBe(true);
    expect(probe).not.toHaveBeenCalled();
  });
  it('a refusal or a bug is neither', async () => {
    for (const s of [400, 401, 402, 403, 500]) expect(await isServerDown(err(s), yes)).toBe(false);
    expect(await isServerDown(new Error('sqlite'), yes)).toBe(false);
  });
  it('pages name the right culprit, and stay silent when the server answered', async () => {
    expect(await connectionProblem(err(0), yes)).toMatch(/خادمنا/);
    expect(await connectionProblem(err(503), no)).toMatch(/خادمنا/);
    expect(await connectionProblem(err(0), no)).toBe('لا يوجد اتصال بالإنترنت.');
    expect(await connectionProblem(err(403), yes)).toBeNull();
  });
  it('airplane mode is known without a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { onLine: false });
    expect(await internetReachable()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('Wi-Fi with no internet behind it counts as offline', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('failed')));
    expect(await internetReachable()).toBe(false);
  });
});
