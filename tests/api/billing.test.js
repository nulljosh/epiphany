import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({ event: null, sub: null, checkout: vi.fn(), cancel: vi.fn(), portal: vi.fn(), list: vi.fn(), create: vi.fn(), write: vi.fn(), endpoints: vi.fn() }));
vi.mock('stripe', () => ({ default: class {
  webhooks = { constructEventAsync: vi.fn(async () => s.event) };
  webhookEndpoints = { list: s.endpoints };
  subscriptions = { retrieve: vi.fn(async () => s.sub), cancel: s.cancel };
  prices = { list: s.list, create: s.create };
  checkout = { sessions: { create: s.checkout } };
  billingPortal = { sessions: { create: s.portal } };
} }));
vi.mock('../../server/api/_kv.js', () => ({ getKv: async () => ({ setStrict: s.write, getStrict: vi.fn(), get: vi.fn(), set: s.write }) }));
import billing from '../../server/api/billing.js';
import webhook from '../../server/api/stripe-webhook.js';

const run = async (handler, req) => {
  const out = {}; const res = { status: (c) => { out.status = c; return res; }, json: (b) => { out.body = b; return res; } };
  await handler({ method: 'POST', query: {}, body: {}, headers: { 'x-service-key': 'svc' }, ...req }, res);
  return out;
};
const checkout = { action: 'checkout' };
const buyer = { app: 'patois', plan: 'monthly', user_id: 'u1', email: 'a@b.test', trial: true };

describe('billing for the other apps', () => {
  beforeEach(() => {
    process.env.SPARK_SERVICE_KEY = 'svc';
    for (const f of [s.checkout, s.cancel, s.portal, s.list, s.create, s.write, s.endpoints]) f.mockReset();
    s.checkout.mockResolvedValue({ url: 'https://stripe.test' }); s.portal.mockResolvedValue({ url: 'https://portal.test' });
    s.cancel.mockResolvedValue({ status: 'canceled' }); s.list.mockResolvedValue({ data: [{ id: 'price_1' }] }); s.create.mockResolvedValue({ id: 'price_new' });
    s.endpoints.mockResolvedValue({ data: [] });
    s.sub = { id: 'sub_1', customer: 'cus_1', status: 'trialing', metadata: { app: 'patois', user_id: 'u1' } };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })));
    vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); delete process.env.SPARK_SERVICE_KEY; });

  it('refuses every call without the service key, and when no key is set', async () => {
    expect((await run(billing, { query: checkout, body: buyer, headers: {} })).status).toBe(403);
    expect((await run(billing, { query: checkout, body: buyer, headers: { 'x-service-key': 'bad' } })).status).toBe(403);
    delete process.env.SPARK_SERVICE_KEY;
    expect((await run(billing, { query: checkout, body: buyer, headers: { 'x-service-key': '' } })).status).toBe(403);
    expect(s.checkout).not.toHaveBeenCalled();
  });
  it('sells with a 3-day trial and names the app and account on the subscription', async () => {
    expect((await run(billing, { query: checkout, body: buyer })).body.url).toBe('https://stripe.test');
    const p = s.checkout.mock.calls[0][0];
    expect(p.subscription_data).toEqual({ metadata: { app: 'patois', user_id: 'u1' }, trial_period_days: 3 });
    expect(p.client_reference_id).toBeUndefined(); // Talli and Melete would read it as one of their own buyers
  });
  it('charges today when the trial is off', async () => {
    await run(billing, { query: checkout, body: { ...buyer, trial: false } });
    expect(s.checkout.mock.calls[0][0].subscription_data.trial_period_days).toBeUndefined();
  });
  it('makes the price once, at the right amount', async () => {
    s.list.mockResolvedValue({ data: [] });
    await run(billing, { query: checkout, body: { ...buyer, plan: 'yearly' } });
    expect(s.create).toHaveBeenCalledWith(expect.objectContaining({ lookup_key: 'patois_pro_yearly', unit_amount: 1499, recurring: { interval: 'year' } }));
  });
  it('rejects an app it does not sell', async () => {
    expect((await run(billing, { query: checkout, body: { ...buyer, app: 'constructor' } })).status).toBe(400);
  });
  it('only cancels app subscriptions', async () => {
    expect((await run(billing, { query: { action: 'cancel' }, body: { subscription_id: 'sub_1' } })).body.status).toBe('canceled');
    s.sub.metadata = {};
    expect((await run(billing, { query: { action: 'cancel' }, body: { subscription_id: 'sub_2' } })).status).toBe(400);
    expect(s.cancel).toHaveBeenCalledTimes(1);
  });

  const hook = { rawBody: '{}', headers: { 'stripe-signature': 'x' } };
  it('passes an app subscription to the shared API and leaves Epiphany alone', async () => {
    s.event = { type: 'customer.subscription.updated', data: { object: { object: 'subscription', id: 'sub_1', customer: 'cus_1', status: 'active', metadata: { app: 'patois', user_id: 'u1' } } } };
    expect((await run(webhook, hook)).status).toBe(200);
    const [url, o] = fetch.mock.calls[0];
    expect(url).toBe('https://api.jaybulb.com/pro/patois/stripe');
    expect(JSON.parse(o.body)).toEqual({ user_id: 'u1', subscription_id: 'sub_1', customer: 'cus_1', status: 'trialing' }); // Stripe's current status, not the event's
    expect(s.write).not.toHaveBeenCalled();
  });
  it('asks Stripe to retry when the shared API is down', async () => {
    fetch.mockResolvedValue(new Response('', { status: 503 }));
    s.event = { type: 'checkout.session.completed', data: { object: { object: 'checkout.session', subscription: 'sub_1', metadata: { app: 'patois', user_id: 'u1' } } } };
    expect((await run(webhook, hook)).status).toBe(500);
  });
});
