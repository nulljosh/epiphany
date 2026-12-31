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
const pull = (buy) => pullSnapshot(adapter, kv, 'u', { buy });

describe('paid brokerage refreshes', () => {
  it('the hourly job never pays, however old the numbers are', async () => {
    for (let h = 0; h < 24 * 31; h++) { await pull(); vi.advanceTimersByTime(HOUR); }
    expect(bought).toBe(0);
  });

  it('opening the app pays only for numbers over 12 hours old', async () => {
    asOf = Date.now() - 11 * HOUR; await pull('open');
    expect(bought).toBe(0);
    asOf = Date.now() - 13 * HOUR; await pull('open');
    expect(bought).toBe(1);
  });

  it('automatic refreshes are spread over the month and leave some for Sync', async () => {
    const days = [];
    for (let d = 0; d < 31; d++) { asOf = Date.now() - 13 * HOUR; const was = bought; await pull('open'); if (bought > was) days.push(d); vi.advanceTimersByTime(DAY); }
    expect(days).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30]);
  });

  it('pressing Sync works the same day an automatic refresh was used', async () => {
    asOf = Date.now() - 13 * HOUR; await pull('open');
    vi.advanceTimersByTime(4 * HOUR);
    await pull('open');
    expect(bought).toBe(1);
    await pull('asked');
    expect(bought).toBe(2);
  });

  it('two syncs at once buy one refresh', async () => {
    asOf = Date.now() - DAY;
    await Promise.all([pull('asked'), pull('asked')]);
    expect(bought).toBe(1);
  });

  it.each([1, 2, 3])('the heaviest user with %i brokerages costs under a dollar a month, and the next month starts fresh', async (n) => {
    conns = Array.from({ length: n }, (_, i) => ({ id: `c${i}` }));
    const month = async () => { for (let i = 0; i < 31 * 24; i++) { asOf = Date.now() - 2 * DAY; await pull('asked'); vi.advanceTimersByTime(HOUR); } };
    await month();
    expect(bought).toBeGreaterThan(15);
    expect(bought * 0.05).toBeLessThan(1);
    const first = bought;
    await pull('asked');
    expect(bought).toBe(first + n);
  });

  it('a refresh SnapTrade refuses is not counted', async () => {
    refuse = true;
    for (let i = 0; i < 30; i++) await pull('asked');
    refuse = false; await pull('asked');
    expect(bought).toBe(1);
  });
});
