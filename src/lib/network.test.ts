import { afterEach, describe, expect, it, vi } from 'vitest';

const state = { platform: 'android', plugin: true, get: vi.fn() };
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => state.platform, isPluginAvailable: () => state.plugin },
  registerPlugin: () => ({ get: () => state.get() }),
}));
const { phoneOffline } = await import('./network');

afterEach(() => { vi.unstubAllGlobals(); state.platform = 'android'; state.plugin = true; });

describe('phoneOffline', () => {
  it('airplane mode under a VPN: the page says online, Android knows better', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    state.get.mockResolvedValue({ online: false });
    expect(await phoneOffline()).toBe(true);
    state.get.mockResolvedValue({ online: true });
    expect(await phoneOffline()).toBe(false);
  });
  it('when nobody can tell, the request goes out', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    state.get.mockRejectedValue(new Error('x'));
    expect(await phoneOffline()).toBe(false);
    state.platform = 'web';
    expect(await phoneOffline()).toBe(false);
  });
  it('a plain «offline» from the page is enough', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    expect(await phoneOffline()).toBe(true);
  });
});
