import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { checkFilings, newFilings, rememberFilings, FILING_ALERTS_KEY } from '../../src/hooks/useFilingAlerts.js';

describe('filing alerts', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('notifies through the service worker, which Android requires', async () => {
    const showNotification = vi.fn();
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ showNotification }) } });
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ pilots: [{ id: 'a', name: 'A', fund: 'F', filing: 'a/2' }] }) }));
    localStorage.setItem(FILING_ALERTS_KEY, '1');
    rememberFilings([{ id: 'a', filing: 'a/1' }]);
    await checkFilings();
    expect(showNotification).toHaveBeenCalledWith('A: new filing', expect.objectContaining({ tag: 'filing-a' }));
  });

  it('flags only a filing that replaced one already seen', () => {
    const pilots = [{ id: 'a', filing: 'a/2' }, { id: 'b', filing: 'b/1' }, { id: 'c', filing: 'c/1' }];
    expect(newFilings(pilots, { a: 'a/1', b: 'b/1' }).map(p => p.id)).toEqual(['a']);
  });

  it('keeps the record of an investor missing from a partial answer', () => {
    rememberFilings([{ id: 'a', filing: 'a/1' }, { id: 'b', filing: 'b/1' }]);
    rememberFilings([{ id: 'a', filing: 'a/2' }]);
    expect(JSON.parse(localStorage.getItem('epiphany_filings_seen'))).toEqual({ a: 'a/2', b: 'b/1' });
  });
});
