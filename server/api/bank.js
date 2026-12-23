// Read-only bank link through Plaid, for banks SnapTrade has no connection to (RBC, its banking and
// its Direct Investing). Runs beside SnapTrade: both feed the same portfolio, with no cap on links.
// The person signs in on Plaid's hosted page, so their bank password never reaches us.
// No-ops cleanly until PLAID_CLIENT_ID, PLAID_SECRET and PLAID_TOKEN_KEY are set.
//
// POST /api/bank  (authenticated session)
//   { action: 'status' }              linked banks, finishing a link the person just completed
//   { action: 'connect' }             { linkUrl } for the hosted sign-in
//   { action: 'disconnect', itemId }  revokes the link at Plaid and drops its balances
//
// Everything lives in one KV record, bank:<userId>: { items, pending, accounts, syncedAt }.
import { getKv } from './_kv.js';
import { seal, unseal } from './_seal.js';
import { checkRateLimit } from './_ratelimit.js';
import { getSessionUser, errorResponse } from './auth-helpers.js';
import { isAdmin } from './gates.js';
import { categorizeTransaction, summarizeTransactions } from './statements-shared.js';

const FRESH_MS = 6 * 60 * 60 * 1000; // Plaid itself re-reads a bank one to four times a day
const RETURN_URL = 'https://epiphany.jaybulb.com/';
const bankKey = (userId) => `bank:${userId}`;

export const bankConfigured = () => Boolean(process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET && process.env.PLAID_TOKEN_KEY);

// A Plaid access token reads someone's bank account, so it is sealed on its own, inside a record that is sealed too.
export { seal, unseal };

async function plaid(path, body) {
  const res = await fetch(`https://${process.env.PLAID_ENV || 'production'}.plaid.com${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: process.env.PLAID_CLIENT_ID, secret: process.env.PLAID_SECRET, ...body }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`[Plaid] ${path} ${res.status} ${data.error_code || ''}`), { code: data.error_code });
  return data;
}

// Already gone at Plaid is fine; anything else must surface, or we would forget a link that still reads the bank.
async function removeItem(item) {
  try { await plaid('/item/remove', { access_token: unseal(item.token) }); }
  catch (err) { if (!['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN'].includes(err.code)) throw err; }
}

// The last four digits of each account a link reads. Older items never stored them, so read them off the account names.
const masksOf = (item, record) => item.masks
  || (record.accounts || []).filter((a) => a.itemId === item.itemId).map((a) => a.name.split(' ').pop());

// Swap a finished hosted sign-in for access tokens. Any number of logins can be linked, two RBC
// logins included. Signing in again to accounts already linked replaces that link, which is also
// how an expired login gets fixed.
async function finishPending(record, save) {
  const { link_sessions: sessions = [] } = await plaid('/link/token/get', { link_token: record.pending.token });
  const added = sessions.flatMap((s) => s.results?.item_add_results || []);
  if (!added.length) return;
  for (const result of added) {
    const { access_token: token, item_id: itemId } = await plaid('/item/public_token/exchange', { public_token: result.public_token });
    const institutionId = result.institution?.institution_id || itemId;
    const masks = await plaid('/accounts/get', { access_token: token }).then((r) => r.accounts.map((a) => a.mask).filter(Boolean)).catch(() => []);
    const old = record.items.filter((i) => i.institutionId === institutionId && masksOf(i, record).some((m) => masks.includes(m)));
    record.items = [...record.items.filter((i) => !old.includes(i)), { itemId, institutionId, name: result.institution?.name || 'Bank', masks, token: seal(token) }];
    record.pending = null;
    await save(); // before anything else can fail: the exchange works once
    for (const i of old) await removeItem(i).catch((e) => console.warn('[BANK] old link not removed:', e.message));
  }
}

// Plaid's own category, for shops our word list doesn't know. Loans, fees and one-offs stay in the review queue.
const PLAID = {
  FOOD_AND_DRINK: 'food', GENERAL_MERCHANDISE: 'shopping', HOME_IMPROVEMENT: 'shopping', ENTERTAINMENT: 'entertainment',
  MEDICAL: 'health', PERSONAL_CARE: 'health', GENERAL_SERVICES: 'services', TRANSPORTATION: 'transit',
  FOOD_AND_DRINK_GROCERIES: 'groceries', FOOD_AND_DRINK_COFFEE: 'coffee', FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: 'liquor',
  TRANSPORTATION_GAS: 'gas', MEDICAL_PHARMACIES_AND_SUPPLEMENTS: 'pharmacy', GENERAL_MERCHANDISE_PET_SUPPLIES: 'pets',
  GENERAL_SERVICES_INSURANCE: 'insurance', GENERAL_SERVICES_AUTOMOTIVE: 'auto', PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: 'fitness',
  PERSONAL_CARE_LAUNDRY_AND_DRY_CLEANING: 'laundry', RENT_AND_UTILITIES: 'utilities', RENT_AND_UTILITIES_RENT: 'housing',
};

// Plaid counts money out as positive; statements count it as negative.
export function toTransaction(t) {
  const amount = -t.amount;
  const known = categorizeTransaction(t.name), theirs = t.personal_finance_category;
  const category = known === 'uncategorized' ? PLAID[theirs?.detailed] ?? PLAID[theirs?.primary] ?? known : known;
  // A deposit with no known merchant is income, not something to review.
  return { date: t.date, description: t.name, amount, category: amount > 0 && known === 'uncategorized' ? null : category };
}

// One record per month is the rule everywhere statements are read, so an uploaded statement keeps its
// month and the bank fills the rest. That also stops the same RBC purchase counting twice.
// ponytail: a month with a PDF from a different account hides the bank's rows; merge by account if that bites.
// partial: a bank failed or is still loading, so rows already saved stay beside the ones just pulled.
export function mergeBankMonths(statements, transactions, { partial = false } = {}) {
  const rowKey = (t) => `${t.date}|${t.description}|${t.amount}`;
  const linked = statements.filter((s) => s.bank);
  const uploaded = new Set(statements.filter((s) => !s.bank).map((s) => s.spendingMonth?.sortKey));
  const reviewed = new Set(linked.flatMap((s) => s.transactions || []).filter((t) => t.reviewed).map(rowKey));
  const byMonth = {};
  for (const t of transactions) (byMonth[t.date.slice(0, 7)] ||= []).push(reviewed.has(rowKey(t)) ? { ...t, reviewed: true } : t);
  if (partial) {
    for (const s of linked) {
      const rows = byMonth[s.id.slice('bank:'.length)];
      if (!rows) continue;
      // Matched one for one, so two equal purchases on a day stay two.
      const pulled = rows.map(rowKey);
      for (const t of s.transactions || []) {
        const i = pulled.indexOf(rowKey(t));
        if (i === -1) rows.push(t); else pulled.splice(i, 1);
      }
    }
  }
  const fresh = Object.entries(byMonth).filter(([month]) => !uploaded.has(month)).map(([month, rows]) => ({
    id: `bank:${month}`, bank: true, filename: 'Linked bank', uploadedAt: new Date().toISOString(),
    spendingMonth: summarizeTransactions(rows, 'Linked bank'), transactions: rows,
  }));
  const replaced = new Set(fresh.map((s) => s.id));
  return [...statements.filter((s) => !replaced.has(s.id)), ...fresh]
    .sort((a, b) => String(a.spendingMonth?.sortKey || '').localeCompare(String(b.spendingMonth?.sortKey || '')));
}

// What an investment account holds (RBC Direct Investing, which SnapTrade cannot reach). A bank that
// offers no investments, or a link made before investments were asked for, simply has none.
async function pullHoldings(access_token, accounts, label, itemId) {
  let data;
  try { data = await plaid('/investments/holdings/get', { access_token }); }
  catch (err) { if (err.code === 'ITEM_LOGIN_REQUIRED') throw err; return []; }
  const names = new Map(accounts.filter((a) => a.type === 'investment').map((a) => [a.account_id, label(a)]));
  const securities = new Map(data.securities.map((s) => [s.security_id, s]));
  return data.holdings.filter((h) => names.has(h.account_id) && h.iso_currency_code === 'CAD').map((h) => {
    const s = securities.get(h.security_id) || {};
    return {
      symbol: s.ticker_symbol || s.name || 'Cash', shares: h.quantity, marketValue: h.institution_value,
      costBasis: h.cost_basis != null && h.quantity ? h.cost_basis / h.quantity : null, account: names.get(h.account_id), itemId,
    };
  });
}

async function pullItem(item) {
  const access_token = unseal(item.token);
  // Whole months only, so rebuilding a month never drops its early rows.
  const now = new Date();
  const start_date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 1)).toISOString().slice(0, 10);
  const { accounts: all } = await plaid('/accounts/get', { access_token });
  // ponytail: Canadian-dollar accounts only; a US-dollar one would need converting before it joins the totals.
  const cad = all.filter((a) => ['depository', 'investment'].includes(a.type) && a.balances?.iso_currency_code === 'CAD');
  const ids = new Set(cad.filter((a) => a.type === 'depository').map((a) => a.account_id));
  const label = (a) => `${item.name} ${a.name}${a.mask ? ` ${a.mask}` : ''}`;
  const rows = [];
  let ready = true;
  try {
    for (let offset = 0, total = 1; offset < total;) {
      const page = await plaid('/transactions/get', { access_token, start_date, end_date: now.toISOString().slice(0, 10), options: { count: 500, offset } });
      if (!page.transactions.length) break;
      rows.push(...page.transactions);
      offset += page.transactions.length;
      total = page.total_transactions;
    }
  } catch (err) {
    if (err.code !== 'PRODUCT_NOT_READY') throw err;
    ready = false; // a new link has balances a minute before history
  }
  return {
    accounts: cad.map((a) => ({
      // The last digits keep names unique: the native apps use the name as the row's id.
      name: label(a),
      type: a.type === 'investment' ? 'investment' : a.subtype === 'checking' ? 'chequing' : (a.subtype || 'cash'),
      balance: a.balances.current ?? a.balances.available ?? 0, itemId: item.itemId,
    })),
    holdings: cad.some((a) => a.type === 'investment') ? await pullHoldings(access_token, cad, label, item.itemId) : [],
    transactions: rows.filter((t) => ids.has(t.account_id) && !t.pending).map(toTransaction),
    ready,
  };
}

// One writer at a time: two page loads racing on the record could drop a token that was just issued.
async function withLock(kv, userId, fn) {
  const lock = `bank:lock:${userId}`;
  if (!(await kv.set(lock, 1, { nx: true, ex: 60 }))) return { busy: true };
  try { return { value: await fn() }; } finally { await kv.del(lock); }
}

// Returns the bank record, refreshed when it is stale or a sign-in is waiting. Never throws: callers
// are page loads, and old numbers with a flag beat an error.
export async function refreshBank(kv, userId) {
  const stored = await kv.get(bankKey(userId));
  if (!stored || !bankConfigured() || !isDue(stored)) return stored;
  try {
    const { value } = await withLock(kv, userId, () => refreshLocked(kv, userId));
    return value || stored;
  } catch (err) {
    console.error('[BANK] refresh failed:', err.message);
    return stored;
  }
}

const isDue = (record) => Boolean(record.pending) || (record.items.length > 0
  && Date.now() - Date.parse(record.syncedAt || 0) > (record.ready === false ? 2 * 60 * 1000 : FRESH_MS));

async function refreshLocked(kv, userId) {
  const record = await kv.getStrict(bankKey(userId));
  if (!record) return null;
  const save = () => kv.setStrict(bankKey(userId), record);
  const hadPending = Boolean(record.pending);
  if (hadPending) {
    if (Date.now() > record.pending.expires) { record.pending = null; await save(); }
    else await finishPending(record, save).catch((e) => console.warn('[BANK] link not finished:', e.message));
  }
  const linkedNow = hadPending && !record.pending && record.items.length > 0;
  if (!linkedNow && !isDue({ ...record, pending: null })) return record;

  const accounts = [];
  const holdings = [];
  const transactions = [];
  record.ready = true;
  for (const item of record.items) {
    try {
      const pulled = await pullItem(item);
      accounts.push(...pulled.accounts);
      holdings.push(...pulled.holdings);
      transactions.push(...pulled.transactions);
      if (!pulled.ready) record.ready = false;
      item.error = null;
    } catch (err) {
      console.warn('[BANK] sync failed:', err.message);
      item.error = err.code || 'SYNC_FAILED';
      accounts.push(...(record.accounts || []).filter((a) => a.itemId === item.itemId));
      holdings.push(...(record.holdings || []).filter((h) => h.itemId === item.itemId));
    }
  }
  record.accounts = accounts;
  record.holdings = holdings;
  record.syncedAt = new Date().toISOString();
  await save();
  // One bank that failed or is still loading must not stop the others, so its saved rows are kept.
  if (transactions.length) {
    const key = `statements:${userId}`;
    const stored = await kv.getStrict(key); // strict: an outage read as "none" would wipe the list
    const partial = !record.ready || record.items.some((i) => i.error);
    await kv.setStrict(key, mergeBankMonths(Array.isArray(stored) ? stored : [], transactions, { partial }));
  }
  return record;
}

// Bank rows come only from the record. Saved copies are dropped by tag, or by name when a native
// app saved them back (it does not keep the tag). Mutates and returns data.
export function withBankOverlay(data, record) {
  const rows = record?.accounts || [];
  const names = new Set(rows.map((a) => a.name));
  // Bank holdings sit beside the brokerage's, which the broker overlay has just put in place.
  if (Array.isArray(data.holdings) || record?.holdings?.length) {
    data.holdings = [
      ...(data.holdings || []).filter((h) => h.source !== 'bank' && !names.has(h.account)),
      ...(record?.holdings || []).map(({ itemId, ...h }) => ({ ...h, source: 'bank' })),
    ];
  }
  if (!Array.isArray(data.accounts) && !rows.length) return data;
  data.accounts = [
    ...(data.accounts || []).filter((a) => a.source !== 'bank' && !names.has(a.name)),
    ...rows.map(({ name, type, balance }) => ({ name, type, balance, source: 'bank' })),
  ];
  return data;
}

// A native app saves the whole portfolio back, linked bank rows included. They live in the bank record only,
// which is sealed, so they are taken out before a save.
export function withoutBankRows(data, record) {
  const names = new Set((record?.accounts || []).map((a) => a.name));
  const mine = (source, name) => source !== 'bank' && !names.has(name);
  return {
    ...data,
    ...(Array.isArray(data.accounts) && { accounts: data.accounts.filter((a) => mine(a.source, a.name)) }),
    ...(Array.isArray(data.holdings) && { holdings: data.holdings.filter((h) => mine(h.source, h.account)) }),
  };
}

// Account deletion: revoke every link at Plaid, then forget it.
export async function forgetBank(kv, userId) {
  const record = await kv.get(bankKey(userId));
  if (!record) return;
  for (const item of record.items) await removeItem(item);
  await kv.del(bankKey(userId));
}

async function disconnect(kv, userId, itemId) {
  const record = await kv.getStrict(bankKey(userId));
  const item = record?.items.find((i) => i.itemId === itemId);
  if (!item) return false;
  await removeItem(item);
  const gone = new Set(record.accounts.filter((a) => a.itemId === item.itemId).map((a) => a.name));
  await kv.setStrict(bankKey(userId), {
    ...record, items: record.items.filter((i) => i !== item), accounts: record.accounts.filter((a) => a.itemId !== item.itemId),
    holdings: (record.holdings || []).filter((h) => h.itemId !== item.itemId),
  });
  // A native app may have saved the rows back without their tag.
  const portfolio = await kv.getStrict(`portfolio:${userId}`);
  if (portfolio?.accounts?.some((a) => gone.has(a.name)) || portfolio?.holdings?.some((h) => gone.has(h.account))) {
    await kv.setStrict(`portfolio:${userId}`, {
      ...portfolio, accounts: (portfolio.accounts || []).filter((a) => !gone.has(a.name)),
      ...(portfolio.holdings && { holdings: portfolio.holdings.filter((h) => !gone.has(h.account)) }),
    });
  }
  return true;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!bankConfigured()) return res.status(200).json({ ok: true, configured: false, banks: [] });
  const session = await getSessionUser(req);
  if (!session) return errorResponse(res, 401, 'Authentication required');
  // ponytail: owner only while on Plaid's free trial (10 links ever, removing one frees nothing).
  // Opening it up means a paid plan, then isPro here.
  if (!isAdmin(session.email)) return res.status(200).json({ ok: true, configured: false, banks: [] });
  const kv = await getKv();
  if (!kv) return errorResponse(res, 503, 'Storage unavailable');
  const { userId } = session;
  const action = req.body?.action || 'status';

  try {
    if (action === 'connect') {
      if (!(await checkRateLimit(req, { prefix: 'rl:bank', max: 10 }))) return errorResponse(res, 429, 'Too many requests');
      const request = {
        client_name: 'Epiphany', language: 'en', country_codes: ['CA'],
        user: { client_user_id: userId },
        products: ['transactions'], transactions: { days_requested: 180 },
        account_filters: { depository: { account_subtypes: ['checking', 'savings'] } },
        hosted_link: { completion_redirect_uri: RETURN_URL, url_lifetime_seconds: 1800 },
      };
      // Investment accounts too (RBC Direct Investing), when our Plaid plan has the product; plain banking otherwise.
      const link = await plaid('/link/token/create', {
        ...request, optional_products: ['investments'],
        account_filters: { ...request.account_filters, investment: { account_subtypes: ['all'] } },
      }).catch(() => plaid('/link/token/create', request));
      const { busy } = await withLock(kv, userId, async () => {
        const record = (await kv.getStrict(bankKey(userId))) || { items: [], accounts: [] };
        await kv.setStrict(bankKey(userId), { ...record, pending: { token: link.link_token, expires: Date.now() + 6 * 3600 * 1000 } });
      });
      if (busy) return errorResponse(res, 409, 'Still syncing your bank, try again in a minute');
      return res.status(200).json({ ok: true, configured: true, linkUrl: link.hosted_link_url });
    }

    if (action === 'disconnect') {
      const { busy, value: found } = await withLock(kv, userId, () => disconnect(kv, userId, req.body?.itemId));
      if (busy) return errorResponse(res, 409, 'Still syncing your bank, try again in a minute');
      return found ? res.status(200).json({ ok: true }) : errorResponse(res, 404, 'Bank not found');
    }

    const record = await refreshBank(kv, userId);
    return res.status(200).json({
      ok: true, configured: true, syncedAt: record?.syncedAt || null,
      // Two logins at one bank are told apart by an account's last digits.
      banks: (record?.items || []).map((i, _, all) => ({
        itemId: i.itemId, stopped: Boolean(i.error),
        name: all.filter((o) => o.name === i.name).length > 1 && masksOf(i, record)[0] ? `${i.name} ${masksOf(i, record)[0]}` : i.name,
      })),
    });
  } catch (err) {
    console.error('[BANK] Error:', err.message);
    return res.status(502).json({ ok: false, error: 'Bank link temporarily unavailable' });
  }
}
