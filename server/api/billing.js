// Subscriptions for the other Jaybulb apps. This Worker already holds the Stripe key and its webhook
// already receives every app's events, so the shared API (api.jaybulb.com) sells through here
// instead of each app carrying its own key.
// Server to server only: every call carries the service key both Workers share. The shared API has
// already checked who is signed in and passes their account id.
import crypto from 'node:crypto';
import Stripe from 'stripe';

let stripe;
const getStripe = () => stripe || (stripe = new Stripe(process.env.STRIPE_SECRET_KEY));

const TRIAL_DAYS = 3;
// Add an app here to sell its Pro. Prices are found by lookup key and made the first time.
export const APPS = {
  patois: { name: 'Patois Pro', url: 'https://patois.jaybulb.com/app/', monthly: 199, yearly: 1499 },
  machaon: { name: 'Machaon Pro', url: 'https://machaon.jaybulb.com/#/insights', monthly: 199, yearly: 1499 },
  melete: { name: 'Melete Pro', url: 'https://melete.jaybulb.com/app', monthly: 199, yearly: 1499 },
};

export function isServiceCall(req) {
  const want = Buffer.from((process.env.SPARK_SERVICE_KEY || '').trim());
  const got = Buffer.from(String(req.headers['x-service-key'] || ''));
  return want.length > 0 && want.length === got.length && crypto.timingSafeEqual(want, got);
}

async function priceFor(id, plan) {
  const app = APPS[id];
  const lookup_key = `${id}_pro_${plan}`;
  const found = await getStripe().prices.list({ lookup_keys: [lookup_key], active: true, limit: 1 });
  if (found.data[0]) return found.data[0].id;
  const price = await getStripe().prices.create({
    lookup_key, unit_amount: app[plan], currency: 'usd',
    recurring: { interval: plan === 'yearly' ? 'year' : 'month' },
    product_data: { name: app.name },
  });
  return price.id;
}

// The subscription as Stripe has it now, sent to the shared API. Reading it fresh means a late or
// repeated webhook can never write an old status. Throws on failure so Stripe delivers again.
export async function forwardSubscription(subscriptionId) {
  const sub = await getStripe().subscriptions.retrieve(String(subscriptionId));
  const { app, user_id } = sub.metadata || {};
  if (!APPS[app] || !user_id) throw new Error('Subscription has no known app or user');
  const base = (process.env.SPARK_API_URL || 'https://api.jaybulb.com').trim();
  const r = await fetch(`${base}/pro/${app}/stripe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-service-key': (process.env.SPARK_SERVICE_KEY || '').trim() },
    body: JSON.stringify({ user_id, subscription_id: sub.id, customer: String(sub.customer), status: sub.status }),
  });
  if (!r.ok) throw new Error(`Shared API refused the subscription: ${r.status}`);
  return sub.status;
}

// POST ?action=checkout { app, plan, user_id, email?, customer?, trial } -> { url }   no email: Stripe's page asks
// POST ?action=portal   { app, customer }                                -> { url }
// POST ?action=cancel   { subscription_id }                              -> { status }  (account deleted)
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!isServiceCall(req)) return res.status(403).json({ error: 'Forbidden' });
  const { action } = req.query;
  const b = req.body || {};
  try {
    if (action === 'cancel') {
      const sub = await getStripe().subscriptions.retrieve(String(b.subscription_id));
      if (!APPS[sub.metadata?.app]) return res.status(400).json({ error: 'Not an app subscription' });
      if (sub.status === 'canceled') return res.status(200).json({ status: 'canceled' });
      const done = await getStripe().subscriptions.cancel(sub.id);
      return res.status(200).json({ status: done.status });
    }
    const app = Object.hasOwn(APPS, b.app) ? APPS[b.app] : null;
    if (!app) return res.status(400).json({ error: 'Unknown app' });
    if (action === 'checkout') {
      if (!b.user_id) return res.status(400).json({ error: 'Account required' });
      const metadata = { app: b.app, user_id: String(b.user_id) };
      const session = await getStripe().checkout.sessions.create({
        mode: 'subscription',
        line_items: [{ price: await priceFor(b.app, b.plan === 'yearly' ? 'yearly' : 'monthly'), quantity: 1 }],
        success_url: `${app.url}?pro=done`,
        cancel_url: app.url,
        metadata,
        subscription_data: { metadata, ...(b.trial ? { trial_period_days: TRIAL_DAYS } : {}) },
        allow_promotion_codes: true,
        ...(b.customer ? { customer: String(b.customer) } : b.email ? { customer_email: String(b.email) } : {}),
      });
      return res.status(200).json({ url: session.url });
    }
    if (action === 'portal') {
      if (!b.customer) return res.status(404).json({ error: 'No billing account' });
      const session = await getStripe().billingPortal.sessions.create({ customer: String(b.customer), return_url: app.url });
      return res.status(200).json({ url: session.url });
    }
    return res.status(400).json({ error: 'Unknown action' });
  } catch (err) {
    console.error(`[BILLING/${action}]`, err.message);
    return res.status(502).json({ error: 'Billing is unavailable' });
  }
}
