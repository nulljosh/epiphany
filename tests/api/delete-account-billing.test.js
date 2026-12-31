import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const store = new Map();
const list = vi.hoisted(() => vi.fn());
const cancel = vi.hoisted(() => vi.fn());
vi.mock('stripe', () => ({ default: class { subscriptions = { list, cancel }; } }));
vi.mock('../../server/api/_kv.js', () => ({
  getKv: async () => ({
    get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); },
    del: async (k) => { store.delete(k); }, keys: async () => [...store.keys()],
  }),
}));
vi.mock('../../server/api/spark.js', () => ({ sparkConfigured: () => false, sparkRequest: vi.fn() }));
const { default: handler } = await import('../../server/api/auth.js');

const remove = async () => {
  const res = { setHeader: vi.fn(), status: vi.fn((c) => { res.code = c; return res; }), json: vi.fn((b) => { res.body = b; return res; }) };
  await handler({ method: 'POST', query: { action: 'delete-account' }, body: {}, headers: { cookie: 'epiphany_session=tok' }, socket: {} }, res);
  return res;
};

describe('deleting an account stops the money', () => {
  beforeEach(() => {
    store.clear();
    list.mockReset().mockResolvedValue({ data: [] });
    cancel.mockReset().mockResolvedValue({ status: 'canceled' });
    store.set('session:tok', { email: 'me@x.test', userId: 'u1', expiresAt: Date.now() + 1e6 });
    store.set('user:me@x.test', { id: 'u1', email: 'me@x.test', stripe_customer_id: 'cus_me' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('cancels every live Epiphany subscription, and only those', async () => {
    list.mockResolvedValue({ data: [
      { id: 'sub_trial', status: 'trialing' }, { id: 'sub_second', status: 'past_due', metadata: {} },
      { id: 'sub_old', status: 'canceled' }, { id: 'sub_patois', status: 'active', metadata: { app: 'patois' } },
    ] });
    expect((await remove()).code).toBe(200);
    expect(list.mock.calls[0][0]).toMatchObject({ customer: 'cus_me' });
    expect(cancel.mock.calls.map(([id]) => id)).toEqual(['sub_trial', 'sub_second']);
    expect(store.has('user:me@x.test')).toBe(false);
  });

  it('checks both spellings of the customer id', async () => {
    store.set('user:me@x.test', { id: 'u1', email: 'me@x.test', stripe_customer_id: 'cus_a', stripeCustomerId: 'cus_b' });
    expect((await remove()).code).toBe(200);
    expect(list.mock.calls.map(([q]) => q.customer)).toEqual(['cus_a', 'cus_b']);
  });

  it.each([['reading', () => list.mockRejectedValue(new Error('down'))], ['cancelling', () => {
    list.mockResolvedValue({ data: [{ id: 'sub_1', status: 'active' }] }); cancel.mockRejectedValue(new Error('down'));
  }]])('keeps the whole account when Stripe fails while %s', async (_, breakIt) => {
    breakIt();
    store.set('portfolio:u1', {});
    const res = await remove();
    expect(res.code).toBe(503);
    expect(res.body.error).toMatch(/not deleted/);
    expect(['user:me@x.test', 'portfolio:u1', 'session:tok'].every((k) => store.has(k))).toBe(true);
  });

  it('still deletes when Stripe has no such customer, or the account never paid', async () => {
    list.mockRejectedValue(Object.assign(new Error('No such customer'), { code: 'resource_missing' }));
    expect((await remove()).code).toBe(200);
    list.mockClear();
    store.set('session:tok', { email: 'me@x.test', userId: 'u1', expiresAt: Date.now() + 1e6 });
    store.set('user:me@x.test', { id: 'u1', email: 'me@x.test' });
    expect((await remove()).code).toBe(200);
    expect(list).not.toHaveBeenCalled();
  });

  it('unlinks the brokerage and leaves nothing behind, even if SnapTrade is down', async () => {
    vi.stubEnv('SNAPTRADE_CLIENT_ID', 'c'); vi.stubEnv('SNAPTRADE_CONSUMER_KEY', 'k');
    const fetched = vi.fn(async () => { throw new Error('down'); });
    vi.stubGlobal('fetch', fetched);
    for (const k of ['snaptrade:user:u1', 'broker:snapshot:u1', 'statements:u1', 'autopilot:u1', 'watchlist-lists:me@x.test']) store.set(k, { userSecret: 's' });
    store.set('snaptrade:user:u2', { userSecret: 'other' });
    expect((await remove()).code).toBe(200);
    expect(fetched.mock.calls[0][0]).toContain('/snapTrade/deleteUser');
    expect([...store.keys()]).toEqual(['snaptrade:user:u2']);
  });
});
