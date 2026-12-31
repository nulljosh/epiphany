// What Stripe says a customer is paying for, right now. Webhook events are only a nudge to look: they can
// arrive late, twice, out of order or never, so their contents are not saved.
import Stripe from 'stripe';

let stripe;
const getStripe = () => stripe || (stripe = new Stripe(process.env.STRIPE_SECRET_KEY));

// Stripe statuses that still mean "paying" (a trial is Pro; past_due keeps Pro while Stripe retries).
export const STRIPE_LIVE = new Set(['active', 'trialing', 'past_due']);
const RECHECK_MS = 60 * 60 * 1000;

// Every Epiphany subscription the customer has. metadata.app marks another Jaybulb app's (billing.js).
async function ownSubscriptions(customerId, options) {
  try {
    const { data } = await getStripe().subscriptions.list({ customer: String(customerId), status: 'all', limit: 100 }, options);
    return data.filter((s) => !s.metadata?.app);
  } catch (err) {
    if (err.code === 'resource_missing') return []; // no such customer, so nothing can be charged
    throw err;
  }
}

// Account deletion: end every subscription the customer still has, now. Throws when Stripe can't confirm,
// so the caller keeps the account.
export async function cancelSubscriptions(customerId) {
  if (!customerId) return 0;
  const open = (await ownSubscriptions(customerId)).filter((s) => !['canceled', 'incomplete_expired'].includes(s.status));
  for (const s of open) await getStripe().subscriptions.cancel(s.id);
  return open.length;
}

// Save the customer's real state to `sub:<customerId>`, the record the Pro gate reads. Throws on failure.
export async function syncSubscription(kv, customerId, options) {
  const subs = await ownSubscriptions(customerId, options);
  const key = `sub:${customerId}`;
  const had = await kv.getStrict(key);
  // The old $1 purchase has no subscription id and is for life. Nothing a subscription does may replace it.
  if (had?.status === 'active' && !had.subscriptionId) return had;
  // One paying subscription is enough for Pro, whatever happened to the others. Otherwise the newest speaks.
  const [best] = subs.sort((a, b) => STRIPE_LIVE.has(b.status) - STRIPE_LIVE.has(a.status) || (b.created || 0) - (a.created || 0));
  if (!best && !had) return null;
  const item = best?.items?.data?.[0];
  const ends = item?.current_period_end ?? best?.current_period_end;
  const record = {
    ...(best ? { subscriptionId: best.id, priceId: item?.price?.id || null } : had),
    status: best?.status || 'canceled',
    customerId: String(customerId),
    currentPeriodEnd: new Date(ends ? ends * 1000 : Date.now()).toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await kv.setStrict(key, record);
  return record;
}

// For the gate. A record is trusted until the period it covers ends; after that no news means a lost event,
// so ask Stripe, at most hourly. Same rule as refreshAppleSub in iap.js. If Stripe is down, keep what we knew.
export async function currentSubscription(kv, customerId, record) {
  const ends = Date.parse(record.currentPeriodEnd || 0);
  const settled = ends > Date.now() || (record.currentPeriodEnd && !STRIPE_LIVE.has(record.status));
  if (settled || Date.now() - Date.parse(record.updatedAt || 0) < RECHECK_MS) return record;
  try {
    return (await syncSubscription(kv, customerId, { timeout: 5000, maxNetworkRetries: 0 })) || record;
  } catch (err) {
    console.error('[STRIPE] recheck failed:', err.message);
    return record;
  }
}
