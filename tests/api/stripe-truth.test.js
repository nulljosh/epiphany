// Pro must equal what Stripe says, however badly the webhook events arrive.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ event: null, subs: [], down: false, asked: 0 }));
const store = new Map();
vi.mock('stripe', () => ({ default: class {
  webhooks = { constructEventAsync: async () => fake.event };
  webhookEndpoints = { list: async () => ({ data: [] }) };
  subscriptions = {
    list: async () => { fake.asked += 1; if (fake.down) throw new Error('Stripe is down'); return { data: structuredClone(fake.subs) }; },
    retrieve: async (id) => structuredClone(fake.subs.find((s) => s.id === id)),
  };
} }));
vi.mock('../../server/api/_kv.js', () => {
  const get = async (k) => store.get(k) ?? null, set = async (k, v) => { store.set(k, v); return 'OK'; };
  return { getKv: async () => ({ get, set, getStrict: get, setStrict: set, incr: async () => 1 }) };
});
const { default: webhook } = await import('../../server/api/stripe-webhook.js');
const { isProByEmail } = await import('../../server/api/gates.js');

const DAY = 86400e3, me = 'me@x.test', live = ['active', 'trialing', 'past_due'];
const sub = (id, status, endsInDays = 30) => ({ id, object: 'subscription', customer: 'cus_1', status, created: 1, items: { data: [{ price: { id: 'p' }, current_period_end: Math.round((Date.now() + endsInDays * DAY) / 1000) }] } });
const deliver = async (object, type = 'customer.subscription.updated') => {
  fake.event = { type, data: { object: structuredClone(object) } };
  const res = { status: vi.fn((c) => { res.code = c; return res; }), json: vi.fn(() => res) };
  await webhook({ method: 'POST', rawBody: '{}', headers: {} }, res);
  return res.code;
};
const pro = () => isProByEmail(me);

describe('Pro follows Stripe', () => {
  beforeEach(() => {
    store.clear(); Object.assign(fake, { event: null, subs: [], down: false, asked: 0 });
    store.set(`user:${me}`, { email: me, stripe_customer_id: 'cus_1' });
    vi.stubEnv('ADMIN_EMAILS', ''); vi.stubEnv('EPIPHANY_REQUIRE_PRO', 'true');
    vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('an old "canceled" event arriving late does not switch off a paying customer', async () => {
    fake.subs = [sub('sub_1', 'active')];
    await deliver(sub('sub_1', 'canceled'), 'customer.subscription.deleted');
    expect(await pro()).toBe(true);
  });

  it('cancelling a duplicate keeps Pro while the other one still bills', async () => {
    fake.subs = [{ ...sub('sub_new', 'canceled'), created: 9 }, sub('sub_old', 'active')];
    await deliver(fake.subs[0], 'customer.subscription.deleted');
    expect(await pro()).toBe(true);
    expect(store.get('sub:cus_1').subscriptionId).toBe('sub_old');
  });

  it('a $1 lifetime record survives anything a subscription does', async () => {
    store.set('sub:cus_1', { status: 'active', customerId: 'cus_1' });
    fake.subs = [sub('sub_1', 'canceled')];
    await deliver(fake.subs[0], 'customer.subscription.deleted');
    expect(await pro()).toBe(true);
  });

  it("another Jaybulb app's subscription is not Epiphany Pro", async () => {
    fake.subs = [{ ...sub('sub_p', 'active'), metadata: { app: 'patois' } }, sub('sub_1', 'canceled')];
    await deliver(fake.subs[1]);
    expect(await pro()).toBe(false);
  });

  it('asks Stripe to send the event again when Stripe cannot be read', async () => {
    fake.down = true;
    expect(await deliver(sub('sub_1', 'active'))).toBe(500);
  });

  it('a lost cancel event is caught once the paid period ends; an outage changes nothing', async () => {
    fake.subs = [sub('sub_1', 'active', 5)];
    await deliver(fake.subs[0]);
    fake.asked = 0;
    fake.subs = [sub('sub_1', 'canceled', 5)]; // this event never arrives
    expect(await pro()).toBe(true); // already paid for
    expect(fake.asked).toBe(0);
    vi.useFakeTimers({ now: Date.now() + 6 * DAY });
    fake.down = true;
    expect(await pro()).toBe(true);
    fake.down = false;
    expect(await pro()).toBe(false);
    fake.asked = 0; await pro();
    expect(fake.asked).toBe(0); // settled, no more questions
  });

  it('matches the truth after 500 random histories, shuffled and repeated', async () => {
    let seed = 7; const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const states = ['active', 'trialing', 'past_due', 'canceled', 'unpaid', 'incomplete_expired'];
    for (let run = 0; run < 500; run++) {
      store.delete('sub:cus_1');
      const lifetime = rnd(10) === 0;
      if (lifetime) store.set('sub:cus_1', { status: 'active', customerId: 'cus_1' });
      const subs = [], late = [];
      for (let step = 0; step < 6; step++) {
        const id = `sub_${rnd(3)}`, next = { ...sub(id, states[rnd(6)]), created: step };
        const at = subs.findIndex((s) => s.id === id);
        if (at < 0) subs.push(next); else subs[at] = next;
        late.push(next); if (rnd(3) === 0) late.push(next);
      }
      fake.subs = subs;
      for (const e of late.sort(() => rnd(3) - 1)) await deliver(e);
      expect(await pro(), `run ${run}`).toBe(lifetime || subs.some((s) => live.includes(s.status)));
    }
  });
});
