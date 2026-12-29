import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./storage', async (original) => ({ ...await original<object>(), getToken: () => null }));
const { chatThreads } = await import('./api');

afterEach(() => { vi.unstubAllGlobals(); });

describe('no network on the phone', () => {
  it('fails at once, without a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { onLine: false });
    await expect(chatThreads()).rejects.toMatchObject({ status: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('still asks when the phone thinks it is online', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"threads":[]}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { onLine: true });
    await expect(chatThreads()).resolves.toEqual({ threads: [] });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
