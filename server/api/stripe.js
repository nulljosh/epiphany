import Stripe from 'stripe';
import { getKv } from './_kv.js';
import { isProByEmail } from './gates.js';
import { getSessionUser } from './auth-helpers.js';

let stripe;
function getStripe() {
  if (!stripe) stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripe;
}

const BASE_URL = 'https://epiphany.jaybulb.com';
const TRIAL_DAYS = 3;

// Epiphany Pro: $1.99 a month or $14.99 a year, same as the App Store. The Worker finds its own prices
// by lookup key and creates them the first time, so there is no dashboard step or price-id secret.
const PLANS = {
  monthly: { lookup_key: 'epiphany_pro_monthly', unit_amount: 199, recurring: { interval: 'month' } },
  yearly: { lookup_key: 'epiphany_pro_yearly', unit_amount: 1499, recurring: { interval: 'year' } },
};
async function priceFor(plan) {
  const spec = PLANS[plan] || PLANS.monthly;
  const found = await getStripe().prices.list({ lookup_keys: [spec.lookup_key], active: true, limit: 1 });
  if (found.data[0]) return found.data[0].id;
  const price = await getStripe().prices.create({ ...spec, currency: 'usd', product_data: { name: 'Epiphany Pro' } });
  return price.id;
}

// Every action works on the signed-in account only; nothing trusts a customer id from the client.
// Same cookie and expiry check as sign-in (auth-helpers), so "signed in" means one thing everywhere.
async function sessionUser(kv, req) {
  const session = await getSessionUser(req);
  if (!session?.email) return null;
  return { email: session.email, user: (await kv.get(`user:${session.email}`)) || { email: session.email } };
}

// Account deletion: end every Epiphany subscription this customer still has, now. Reads Stripe, not our
// record, so a second subscription is caught too. Throws when Stripe can't confirm, so the caller keeps the account.
export async function cancelSubscriptions(customerId) {
  if (!customerId) return 0;
  let subs;
  try {
    subs = (await getStripe().subscriptions.list({ customer: String(customerId), status: 'all', limit: 100 })).data;
  } catch (err) {
    if (err.code === 'resource_missing') return 0; // Stripe has no such customer, so nothing can be charged
    throw err;
  }
  // metadata.app marks another Jaybulb app's subscription (billing.js); that one is not ours to end.
  const live = subs.filter((s) => !s.metadata?.app && !['canceled', 'incomplete_expired'].includes(s.status));
  for (const s of live) await getStripe().subscriptions.cancel(s.id);
  return live.length;
}

// Routes (all need a signed-in session):
//   POST ?action=checkout         { plan: 'monthly'|'yearly', trial?: false } → Stripe Checkout URL
//   POST ?action=portal                                       → billing portal URL (cancel, change card)
//   POST ?action=resolve-session  { sessionId }               → links a finished checkout to this account
//   GET  ?action=status                                       → this account's subscription record
export default async function handler(req, res) {
  const kv = await getKv();
  if (!kv) return res.status(503).json({ error: 'Storage unavailable' });
  const { action } = req.query;
  const me = await sessionUser(kv, req);

  if (req.method === 'GET' && action === 'status') {
    const cid = me?.user?.stripe_customer_id;
    const sub = cid ? await kv.get(`sub:${cid}`) : null;
    let pro = me ? await isProByEmail(me.email, req) : false;
    // Old $1 buyers who checked out with no account only hold a customer id in their browser.
    // Honour that for the lifetime one-time record only (no subscriptionId), as the old endpoint did.
    if (!pro && req.query.customerId) {
      const legacy = await kv.get(`sub:${String(req.query.customerId)}`);
      pro = legacy?.status === 'active' && !legacy.subscriptionId;
    }
    return res.status(200).json({ ...(sub || { status: null }), tier: pro ? 'pro' : 'free' });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!me) return res.status(401).json({ error: 'Sign in first' });

  if (action === 'checkout') {
    try {
      if (await isProByEmail(me.email, req)) return res.status(409).json({ error: 'Already Pro' });
      const price = await priceFor(req.body?.plan);
      const cid = me.user.stripe_customer_id;
      const params = {
        mode: 'subscription',
        line_items: [{ price, quantity: 1 }],
        success_url: `${BASE_URL}?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: BASE_URL,
        client_reference_id: me.email,
        allow_promotion_codes: true,
        // One free trial per account, ever. `trial: false` pays today instead (/?pro=1&pay=now), the real-card check.
        subscription_data: me.user.stripeTrialUsed || req.body?.trial === false ? {} : { trial_period_days: TRIAL_DAYS },
        ...(cid ? { customer: cid } : { customer_email: me.email }),
      };
      // Optional promo applied server-side (comp links, e2e). Stripe's own promo box stays on otherwise.
      if (req.body?.promo) {
        const codes = await getStripe().promotionCodes.list({ code: String(req.body.promo), active: true, limit: 1 });
        if (codes.data[0]) { params.discounts = [{ promotion_code: codes.data[0].id }]; delete params.allow_promotion_codes; }
      }
      const session = await getStripe().checkout.sessions.create(params);
      return res.status(200).json({ sessionId: session.id, url: session.url });
    } catch (err) {
      console.error('[STRIPE/checkout] Error:', err.message);
      return res.status(500).json({ error: 'Checkout session creation failed' });
    }
  }

  if (action === 'resolve-session') {
    try {
      const { sessionId } = req.body || {};
      if (!sessionId) return res.status(400).json({ error: 'Session ID required' });
      const session = await getStripe().checkout.sessions.retrieve(String(sessionId));
      // Only the account that started the checkout can claim it.
      if (session.client_reference_id !== me.email) return res.status(403).json({ error: 'Checkout belongs to another account' });
      if (session.customer && me.user.stripe_customer_id !== session.customer) {
        await kv.set(`user:${me.email}`, { ...me.user, stripe_customer_id: session.customer });
      }
      return res.status(200).json({ customerId: session.customer });
    } catch (err) {
      console.error('[STRIPE/resolve-session] Error:', err.message);
      return res.status(500).json({ error: 'Failed to resolve session' });
    }
  }

  if (action === 'portal') {
    try {
      const cid = me.user.stripe_customer_id;
      if (!cid) return res.status(404).json({ error: 'No billing account' });
      const session = await getStripe().billingPortal.sessions.create({ customer: cid, return_url: BASE_URL });
      return res.status(200).json({ url: session.url });
    } catch (err) {
      console.error('[STRIPE/portal] Error:', err.message);
      return res.status(500).json({ error: 'Failed to create portal session' });
    }
  }

  return res.status(400).json({ error: 'Unknown action' });
}
