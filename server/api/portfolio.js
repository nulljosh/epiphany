import { getKv } from './_kv.js';
import { getSessionUser, errorResponse } from './auth-helpers.js';
import { checkRateLimit } from './_ratelimit.js';
import { refreshBank, withBankOverlay, withoutBankRows } from './bank.js';
import { paidDown } from '../../src/utils/debtPayoff.js';

const ARRAY_FIELDS = ['holdings', 'accounts', 'debt', 'goals', 'spending', 'giving', 'incomePhases', 'subscriptions', 'bills', 'credits'];

// Debts removed from the books (old "Dad" $25 loan repaid; Visa is back on
// the books as of 2026-09-20). Stale copies persist in KV and localStorage and kept
// resurfacing on every client -- scrub them at the source.
function scrubRemovedDebts(data) {
  if (!data || !Array.isArray(data.debt)) return data;
  return {
    ...data,
    debt: data.debt.filter(d => {
      const name = String(d.name || '').toLowerCase();
      if ((name.includes('dad') || name.includes('mom')) && Number(d.balance) <= 25) return false;
      if (name.includes('apple developer')) return false;
      return true;
    }),
  };
}

const hasTypedRows = (d) => ['debt', 'goals', 'bills', 'subscriptions', 'giving', 'incomePhases', 'credits'].some((f) => d[f]?.length)
  || Boolean(d.budget?.income?.length || d.budget?.expenses?.length);

function validatePortfolioPayload(data) {
  if (!data || typeof data !== 'object') return { valid: false, error: 'Invalid data format' };

  const errors = [];

  for (const field of ARRAY_FIELDS) {
    if (data[field] && !Array.isArray(data[field])) errors.push(`${field} must be an array`);
  }

  if (Array.isArray(data.holdings)) {
    data.holdings.forEach((h, i) => {
      if (!h.symbol || typeof h.symbol !== 'string') errors.push(`holdings[${i}]: missing symbol`);
      if (typeof h.shares !== 'number' || h.shares < 0) errors.push(`holdings[${i}]: invalid shares`);
    });
  }

  if (data.budget && typeof data.budget === 'object') {
    if (data.budget.income && !Array.isArray(data.budget.income)) errors.push('budget.income must be an array');
    if (data.budget.expenses && !Array.isArray(data.budget.expenses)) errors.push('budget.expenses must be an array');
  }

  return errors.length > 0 ? { valid: false, error: errors.join('; ') } : { valid: true };
}

export default async function handler(req, res) {
  const kv = await getKv();
  let session = await getSessionUser(req);
  let readOnly = false;

  if (!session && typeof req.query?.key === 'string' && req.query.key) {
    if (req.method !== 'GET') {
      return errorResponse(res, 403, 'Read-only API key cannot be used for write requests');
    }
    const userId = await kv.get(`readonly_api:${req.query.key}`).catch(() => null);
    if (userId) {
      session = { userId };
      readOnly = true;
    }
  }

  if (!session) {
    return errorResponse(res, 401, 'Authentication required');
  }
  if (readOnly && req.method !== 'GET') {
    return errorResponse(res, 403, 'Read-only API key cannot be used for write requests');
  }

  const { action } = req.query;
  const kvKey = `portfolio:${session.userId}`;

  // GET: read portfolio
  if (req.method === 'GET' && action === 'get') {
    // Strict: an outage read as "empty" gets saved back by the web app's next sync, wiping the real one.
    const data = scrubRemovedDebts(await kv.getStrict(kvKey))
      || { holdings: [], accounts: [], debt: [], goals: [], spending: [], giving: [], incomePhases: [] };
    console.log(`[portfolio] GET ${kvKey}:`, `${JSON.stringify(data).length} bytes`);

    withBrokerOverlay(data, await kv.get(`broker:snapshot:${session.userId}`));
    // A read-only key only looks; the owner's own visits refresh the bank.
    withBankOverlay(data, readOnly ? await kv.get(`bank:${session.userId}`) : await refreshBank(kv, session.userId));
    return res.status(200).json(data);
  }

  // GET: compact summary for CLI
  if (req.method === 'GET' && action === 'summary') {
    const data = await kv.get(kvKey);
    if (!data) return res.status(200).json({ empty: true });

    const stocksValue = (data.holdings || []).reduce((sum, h) => sum + (h.marketValue ?? (h.shares * (h.costBasis || 0))), 0);
    const cashValue = (data.accounts || []).reduce((sum, a) => sum + (a.cash ?? a.balance ?? 0), 0);
    const owed = (d) => d.owedToMe !== true;
    const debts = (data.debt || []).map((d) => paidDown(d)); // fixed plans count down by month, same as the apps
    const totalDebt = debts.filter(owed).reduce((sum, d) => sum + (d.balance || 0), 0);
    const totalReceivable = debts.filter((d) => !owed(d)).reduce((sum, d) => sum + (d.balance || 0), 0);
    const netWorth = stocksValue + cashValue + totalReceivable - totalDebt;

    const totalIncome = data.budget?.income?.reduce((sum, i) => sum + (i.amount || 0), 0) || 0;
    const totalExpenses = data.budget?.expenses?.reduce((sum, e) => sum + (e.amount || 0), 0) || 0;

    return res.status(200).json({
      netWorth: Math.round(netWorth * 100) / 100,
      stocksValue: Math.round(stocksValue * 100) / 100,
      cashValue: Math.round(cashValue * 100) / 100,
      totalDebt: Math.round(totalDebt * 100) / 100,
      totalReceivable: Math.round(totalReceivable * 100) / 100,
      monthlyIncome: totalIncome,
      monthlyExpenses: totalExpenses,
      surplus: totalIncome - totalExpenses,
      holdingsCount: (data.holdings || []).length,
      topHoldings: (data.holdings || [])
        .map(h => ({ symbol: h.symbol, value: Math.round((h.marketValue ?? (h.shares * (h.costBasis || 0))) * 100) / 100 }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 5),
      debtItems: debts.map(d => ({ name: d.name, balance: d.balance, owedToMe: d.owedToMe === true })),
      updatedAt: data.updatedAt || null,
    });
  }

  // POST: update portfolio
  if (req.method === 'POST' && action === 'update') {
    if (!(await checkRateLimit(req, { prefix: 'rl:portfolio' }))) {
      return errorResponse(res, 429, 'Too many requests');
    }
    const body = req.body;
    const { valid, error } = validatePortfolioPayload(body);
    if (!valid) {
      return res.status(400).json({ error });
    }

    // When _fullReplace is true, the client is sending a complete portfolio
    // (e.g. from the web/iOS editor). Accept it as-is including empty arrays.
    // Otherwise, merge: empty arrays in the request do not overwrite non-empty
    // arrays on the server. This prevents accidental data wipes from partial
    // update clients like `balance update`.
    const fullReplace = body._fullReplace === true;
    const stored = await kv.getStrict(kvKey) || {};
    const existing = fullReplace ? {} : stored;

    const mergeField = (field) => {
      const incoming = Array.isArray(body[field]) ? body[field] : [];
      const current = Array.isArray(existing[field]) ? existing[field] : [];
      return incoming.length > 0 ? incoming : current;
    };

    const mergeBudget = () => {
      const incoming = body.budget || { income: [], expenses: [] };
      const current = existing.budget || { income: [], expenses: [] };
      const hasIncoming = (incoming.income?.length > 0) || (incoming.expenses?.length > 0);
      return hasIncoming ? incoming : current;
    };

    const payload = withoutBankRows(scrubRemovedDebts({
      holdings: mergeField('holdings'),
      accounts: mergeField('accounts'),
      budget: mergeBudget(),
      debt: mergeField('debt'),
      goals: mergeField('goals'),
      spending: mergeField('spending'),
      giving: mergeField('giving'),
      incomePhases: mergeField('incomePhases'),
      subscriptions: mergeField('subscriptions'),
      bills: mergeField('bills'),
      credits: mergeField('credits'),
      telecom: body.telecom ?? existing.telecom ?? null,
      updatedAt: new Date().toISOString(),
    }), await kv.get(`bank:${session.userId}`));

    // A save that drops everything typed in by hand keeps the last good copy next to it.
    if (hasTypedRows(stored) && !hasTypedRows(payload)) await kv.setStrict(`portfolio-backup:${session.userId}`, stored);
    await kv.setStrict(kvKey, payload);
    return res.status(200).json({ ok: true, updatedAt: payload.updatedAt });
  }

  return errorResponse(res, 400, 'Unknown action. Use: get, update, summary');
}

// Overlay the latest broker snapshot so native clients (and the daily value snapshot) always see fresh
// SnapTrade holdings, even if the web app hasn't re-persisted them yet. Mutates and returns data.
export function withBrokerOverlay(data, snapshot) {
  // Rebuilt on every read: a copy saved back by a native client must not outlive the snapshot.
  delete data.brokerStatus;
  if (snapshot?.syncedAt) {
    data.brokerStatus = { syncedAt: snapshot.syncedAt, dataAsOf: snapshot.dataAsOf ?? null, dailyOnly: snapshot.dailyOnly === true };
  }
  if (Array.isArray(snapshot?.holdings) && snapshot.holdings.length > 0
      && (!data.updatedAt || snapshot.syncedAt > data.updatedAt)) {
    data.holdings = snapshot.holdings.map(h => ({
      symbol: h.symbol, shares: h.shares, costBasis: h.costBasis ?? null,
      marketValue: h.marketValue, account: h.account, source: 'broker',
    }));
  }
  if (Array.isArray(snapshot?.accounts) && snapshot.accounts.length > 0
      && (!data.updatedAt || snapshot.syncedAt > data.updatedAt)) {
    const brokerNames = new Set(snapshot.accounts.map(a => a.name));
    // Filter both the explicit `source: 'broker'` tag AND legacy untagged
    // rows that share a broker account's name -- pre-dedup KV saves never
    // set `source`, so those stale rows survived every overlay since and
    // kept duplicating alongside the fresh broker copy.
    const manualAccounts = (data.accounts || []).filter(a => a.source !== 'broker' && !brokerNames.has(a.name));
    const brokerAccounts = snapshot.accounts.map(a => ({
      name: a.name, type: a.type, balance: a.balance, cash: a.cash, source: 'broker',
    }));
    data.accounts = [...manualAccounts, ...brokerAccounts];
  }
  return data;
}
