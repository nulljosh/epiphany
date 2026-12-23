import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const store = new Map();
let email = 'owner';
const kv = {
  get: async (k) => structuredClone(store.get(k) ?? null),
  set: async (k, v, o = {}) => { if (o.nx && store.has(k)) return null; store.set(k, structuredClone(v)); return 'OK'; },
  del: async (k) => { store.delete(k); },
};
kv.getStrict = kv.get; kv.setStrict = kv.set;
vi.mock('../../server/api/_kv.js', () => ({ getKv: async () => kv }));
vi.mock('../../server/api/_ratelimit.js', () => ({ checkRateLimit: async () => true }));
vi.mock('../../server/api/gates.js', () => ({ isAdmin: (email) => email === 'owner' }));
vi.mock('../../server/api/auth-helpers.js', () => ({
  getSessionUser: async () => ({ userId: 'u1', email }),
  errorResponse: (res, status, error) => res.status(status).json({ error }),
}));
const { default: handler, refreshBank, withBankOverlay, mergeBankMonths, toTransaction, seal, unseal } = await import('../../server/api/bank.js');

const call = async (body) => {
  const res = { status(c) { this.code = c; return this; }, json(d) { this.body = d; return this; } };
  await handler({ method: 'POST', headers: {}, body }, res);
  return res;
};
const today = new Date().toISOString().slice(0, 10);
let replies;

beforeEach(() => {
  store.clear();
  Object.assign(process.env, { PLAID_CLIENT_ID: 'c', PLAID_SECRET: 's', PLAID_TOKEN_KEY: 'k' });
  replies = {
    '/link/token/create': { link_token: 'lt', hosted_link_url: 'https://secure.plaid.com/x' },
    '/link/token/get': { link_sessions: [{ results: { item_add_results: [{ public_token: 'pt', institution: { institution_id: 'ins_rbc', name: 'RBC' } }] } }] },
    '/item/public_token/exchange': { access_token: 'access-secret', item_id: 'i1' },
    '/accounts/get': { accounts: [
      { account_id: 'a', name: 'Student', mask: '1234', type: 'depository', subtype: 'checking', balances: { current: 50, iso_currency_code: 'CAD' } },
      { account_id: 'b', name: 'US', type: 'depository', subtype: 'savings', balances: { current: 99, iso_currency_code: 'USD' } },
    ] },
    '/transactions/get': { total_transactions: 2, transactions: [
      { account_id: 'a', name: 'TIM HORTONS', amount: 4, date: today }, { account_id: 'b', name: 'SHELL', amount: 9, date: today },
    ] },
    '/item/remove': {},
    '/investments/holdings/get': { error_code: 'PRODUCTS_NOT_SUPPORTED' },
  };
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const r = replies[new URL(url).pathname];
    return { ok: !r.error_code, status: r.error_code ? 400 : 200, json: async () => r };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); for (const k of ['PLAID_CLIENT_ID', 'PLAID_SECRET', 'PLAID_TOKEN_KEY']) delete process.env[k]; });

describe('bank link', () => {
  it('does nothing without Plaid keys', async () => {
    delete process.env.PLAID_SECRET;
    expect((await call({ action: 'connect' })).body.configured).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stays hidden for everyone but the owner', async () => {
    email = 'someone';
    expect((await call({ action: 'connect' })).body.configured).toBe(false);
    email = 'owner';
    expect(fetch).not.toHaveBeenCalled();
  });

  it('connects, pulls CAD balance and spending, then disconnects cleanly', async () => {
    expect((await call({ action: 'connect' })).body.linkUrl).toContain('plaid.com');
    const { body } = await call({});
    expect(body.banks).toEqual([{ itemId: 'i1', name: 'RBC', stopped: false }]);
    expect(JSON.stringify([...store])).not.toContain('access-secret');
    expect(store.get('bank:u1').accounts).toEqual([{ name: 'RBC Student 1234', type: 'chequing', balance: 50, itemId: 'i1' }]);
    expect(store.get('statements:u1')[0].transactions).toEqual([{ date: today, description: 'TIM HORTONS', amount: -4, category: 'coffee' }]);

    store.set('portfolio:u1', { accounts: [{ name: 'RBC Student 1234', balance: 50 }, { name: 'TFSA', balance: 1 }] });
    expect((await call({ action: 'disconnect', itemId: 'i1' })).body.ok).toBe(true);
    expect(store.get('bank:u1').items).toEqual([]);
    expect(store.get('portfolio:u1').accounts.map((a) => a.name)).toEqual(['TFSA']);
    expect(store.has('bank:lock:u1')).toBe(false);
  });

  it('links as many logins as you like, RBC twice included, and replaces only a re-login', async () => {
    await call({ action: 'connect' });
    await call({});
    // A second RBC login with other accounts joins the first.
    replies['/item/public_token/exchange'] = { access_token: 't2', item_id: 'i2' };
    replies['/accounts/get'] = { accounts: [
      { account_id: 'c', name: 'Joint', mask: '9999', type: 'depository', subtype: 'checking', balances: { current: 5, iso_currency_code: 'CAD' } },
      { account_id: 'd', name: 'DI TFSA', mask: '7777', type: 'investment', subtype: 'tfsa', balances: { current: 1000, iso_currency_code: 'CAD' } },
    ] };
    replies['/investments/holdings/get'] = {
      holdings: [{ account_id: 'd', security_id: 's', quantity: 10, institution_value: 1000, cost_basis: 800, iso_currency_code: 'CAD' }],
      securities: [{ security_id: 's', ticker_symbol: 'RY' }],
    };
    store.set('bank:u1', { ...store.get('bank:u1'), syncedAt: '2020-01-01' });
    await call({ action: 'connect' });
    const { body } = await call({});
    expect(body.banks.map((b) => b.itemId)).toEqual(['i1', 'i2']);
    const record = store.get('bank:u1');
    expect(record.accounts.find((a) => a.name === 'RBC DI TFSA 7777')).toMatchObject({ type: 'investment', balance: 1000 });
    expect(record.holdings.filter((h) => h.itemId === 'i2')).toEqual([{ symbol: 'RY', shares: 10, marketValue: 1000, costBasis: 80, account: 'RBC DI TFSA 7777', itemId: 'i2' }]);
    // Beside the brokerage, never in place of it.
    const data = withBankOverlay({ holdings: [{ symbol: 'VFV', source: 'broker' }] }, record);
    expect(data.holdings.map((h) => [h.symbol, h.source])).toEqual([['VFV', 'broker'], ['RY', 'bank'], ['RY', 'bank']]);
    // Signing in again to the same accounts replaces that login and nothing else.
    replies['/item/public_token/exchange'] = { access_token: 't3', item_id: 'i3' };
    await call({ action: 'connect' });
    expect((await call({})).body.banks.map((b) => [b.itemId, b.name])).toEqual([['i1', 'RBC 1234'], ['i3', 'RBC 9999']]);
  });

  it('keeps the link when Plaid refuses to remove it', async () => {
    store.set('bank:u1', { items: [{ itemId: 'i1', token: seal('t') }], accounts: [] });
    replies['/item/remove'] = { error_code: 'INTERNAL_SERVER_ERROR' };
    expect((await call({ action: 'disconnect', itemId: 'i1' })).code).toBe(502);
    expect(store.get('bank:u1').items).toHaveLength(1);
  });

  it('keeps the last balance and flags the bank when the login expires', async () => {
    const accounts = [{ name: 'RBC', balance: 7, itemId: 'i1' }];
    store.set('bank:u1', { items: [{ itemId: 'i1', name: 'RBC', token: seal('t') }], accounts, syncedAt: '2020-01-01' });
    replies['/accounts/get'] = { error_code: 'ITEM_LOGIN_REQUIRED' };
    const record = await refreshBank(kv, 'u1');
    expect(record.accounts).toEqual(accounts);
    expect(record.items[0].error).toBe('ITEM_LOGIN_REQUIRED');
    expect(store.has('statements:u1')).toBe(false);
  });

  it('keeps syncing statements from one bank while another needs a new login', async () => {
    const month = today.slice(0, 7);
    const saved = [
      { date: today, description: 'TIM HORTONS', amount: -4, category: 'coffee', reviewed: true },
      { date: today, description: 'RBC ONLY SHOP', amount: -20, category: 'shopping' },
    ];
    store.set('statements:u1', [{ id: `bank:${month}`, bank: true, spendingMonth: { sortKey: month }, transactions: saved }]);
    store.set('bank:u1', { items: [{ itemId: 'i1', name: 'Wealthsimple', token: seal('good') }, { itemId: 'i2', name: 'RBC', token: seal('expired') }], accounts: [], syncedAt: '2020-01-01' });
    replies['/transactions/get'] = { total_transactions: 3, transactions: [
      { account_id: 'a', name: 'TIM HORTONS', amount: 4, date: today },
      { account_id: 'a', name: 'TIM HORTONS', amount: 4, date: today },
      { account_id: 'a', name: 'SAFEWAY', amount: 30, date: today },
    ] };
    vi.stubGlobal('fetch', vi.fn(async (url, { body }) => {
      const r = JSON.parse(body).access_token === 'expired' ? { error_code: 'ITEM_LOGIN_REQUIRED' } : replies[new URL(url).pathname];
      return { ok: !r.error_code, status: r.error_code ? 400 : 200, json: async () => r };
    }));
    const record = await refreshBank(kv, 'u1');
    expect(record.items.map((i) => i.error)).toEqual([null, 'ITEM_LOGIN_REQUIRED']);
    const [statement, ...rest] = store.get('statements:u1');
    expect(rest).toEqual([]);
    expect(statement.transactions.map((t) => t.description)).toEqual(['TIM HORTONS', 'TIM HORTONS', 'SAFEWAY', 'RBC ONLY SHOP']);
    expect(statement.spendingMonth.total).toBe(58);
  });

  it('never lets a second page load write while one is syncing', async () => {
    store.set('bank:lock:u1', 1);
    store.set('bank:u1', { items: [], accounts: [], pending: { token: 'lt', expires: Date.now() + 1e6 } });
    await refreshBank(kv, 'u1');
    expect(fetch).not.toHaveBeenCalled();
  });
});

it('uploaded statements keep their month, bank months keep reviewed rows', () => {
  const pdf = { id: 'p', spendingMonth: { sortKey: '2026-10' }, transactions: [] };
  const row = toTransaction({ name: 'ZZZ', amount: 5, date: '2026-11-02' });
  const old = { id: 'bank:2026-11', bank: true, spendingMonth: { sortKey: '2026-11' }, transactions: [{ ...row, reviewed: true }] };
  const out = mergeBankMonths([pdf, old], [{ ...row, date: '2026-10-03' }, row]);
  expect(out.map((s) => s.id)).toEqual(['p', 'bank:2026-11']);
  expect(out[1].transactions[0].reviewed).toBe(true);
});

it('overlay replaces saved bank rows, tagged or not, and leaves the rest', () => {
  const saved = [{ name: 'TFSA', source: 'broker' }, { name: 'Old', source: 'bank' }, { name: 'RBC', balance: 1 }];
  expect(withBankOverlay({ accounts: saved }, { accounts: [{ name: 'RBC', type: 'chequing', balance: 9, itemId: 'i' }] }).accounts)
    .toEqual([saved[0], { name: 'RBC', type: 'chequing', balance: 9, source: 'bank' }]);
  expect(unseal(seal('x'))).toBe('x');
});

describe('Plaid categories', () => {
  const row = (name, amount, personal_finance_category) => toTransaction({ date: '2026-12-01', name, amount, personal_finance_category }).category;
  it('fill in shops our own list does not know, most specific first', () => {
    expect(row('QZX 114', 9, { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE' })).toBe('coffee');
    expect(row('QZX 114', 9, { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_RESTAURANT' })).toBe('food');
    expect(row('Starbucks', 9, { primary: 'TRANSPORTATION' })).toBe('starbucks');
    expect(row('QZX 114', 9, { primary: 'BANK_FEES' })).toBe('uncategorized');
    expect(row('QZX 114', -9, { primary: 'FOOD_AND_DRINK' })).toBe(null); // money in is not spending
  });
});
