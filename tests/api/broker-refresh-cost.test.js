// SnapTrade charges $0.05 per connection for each refresh we ask for; its own daily update is free.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pullSnapshot } from '../../server/api/broker/sync.js';

const HOUR = 3600e3, DAY = 24 * HOUR;
let store, kv, asOf, bought, conns, adapter, refuse;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2027-01-01T00:45:00Z') });
  vi.stubGlobal('fetch', async () => ({ json: async () => ({}) }));
  vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {});
  store = new Map(); bought = 0; refuse = false; conns = [{ id: 'a' }]; asOf = Date.now() - DAY;
  const get = (k) => { const e = store.get(k); return e && (!e.exp || e.exp > Date.now()) ? e.v : null; };
  kv = {
    get: async (k) => get(k), del: async (k) => store.delete(k),
    set: async (k, v, o = {}) => (o.nx && get(k) != null ? null : (store.set(k, { v, exp: o.ex && Date.now() + o.ex * 1000 }), 'OK')),
  };
  adapter = {
    getHoldings: async () => [], getBalance: async () => ({ accounts: [], total: 0 }), getActivities: async () => [],
    getAccounts: async () => [{ holdingsAsOf: new Date(asOf).toISOString(), balance: 5 }], listConnections: async () => conns,
    refreshConnection: async () => { if (refuse) throw new Error('refused'); bought += 1; asOf = Date.now(); },
  };
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const open = () => pullSnapshot(adapter, kv, 'u', { canBuy: true });
// The iPhone and Mac ask every minute while Portfolio is on screen; every ten is enough to show it.
const leaveOpen = async (days, each = () => {}) => { for (let i = 0; i < days * 144; i++) { each(i); await open(); vi.advanceTimersByTime(HOUR / 6); } };

describe('paid brokerage refreshes', () => {
  it('the hourly job never pays, however old the numbers are', async () => {
    for (let h = 0; h < 24 * 31; h++) { await pullSnapshot(adapter, kv, 'u'); vi.advanceTimersByTime(HOUR); }
    expect(bought).toBe(0);
  });

  it('an open app pays only for numbers over 12 hours old', async () => {
    asOf = Date.now() - 11 * HOUR; await open();
    expect(bought).toBe(0);
    asOf = Date.now() - 13 * HOUR; await open();
    expect(bought).toBe(1);
  });

  it.each([1, 2, 3, 4])('left open all month with %i brokerages it costs under a dollar', async (n) => {
    conns = Array.from({ length: n }, (_, i) => ({ id: `c${i}` }));
    await leaveOpen(31);
    expect(bought).toBeGreaterThan(0);
    expect(bought * 0.05).toBeLessThan(1);
  });

  it('numbers never get more than about two days old, even if the free daily update stops', async () => {
    let worst = 0;
    asOf = Date.now();
    await leaveOpen(31, () => { worst = Math.max(worst, Date.now() - asOf); });
    expect(worst / HOUR).toBeLessThan(49);
  });

  it('two syncs at once buy one refresh, and a refused one can be tried again', async () => {
    await Promise.all([open(), open()]);
    expect(bought).toBe(1);
    store.clear(); bought = 0; asOf = Date.now() - DAY; refuse = true;
    await open();
    refuse = false; await open();
    expect(bought).toBe(1);
  });
});
