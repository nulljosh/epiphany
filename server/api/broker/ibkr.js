// Interactive Brokers (Canada) through the Client Portal Web API. Alpaca rejects Canadians, and SnapTrade
// and Wealthsimple stay read only, so this is the broker for live orders from morning-run.js.
// IB Gateway runs on the owner's Mac and cannot be reached from the Worker, so the API lives at
// IBKR_GATEWAY_URL (an https address, such as a proxy in front of the Client Portal gateway).
// Nothing is sent until IBKR_GATEWAY_URL and IBKR_ACCOUNT_ID are both set.
// Drafted without a live account: the request shapes follow the Client Portal docs and are not yet run.

export function ibkrGatewayUrl() {
  return (process.env.IBKR_GATEWAY_URL || '').replace(/\/+$/, '');
}

export function hasIbkrGateway() {
  return Boolean(ibkrGatewayUrl() && process.env.IBKR_ACCOUNT_ID);
}

export class IbkrAdapter {
  constructor(config = {}) {
    this.name = 'ibkr';
    this.accountId = config.accountId || process.env.IBKR_ACCOUNT_ID || null;
    this._conids = new Map();
  }

  async _request(method, path, body = null) {
    const base = ibkrGatewayUrl();
    if (!base || !this.accountId) throw new Error('[IBKR] gateway URL or account ID is not set');
    const res = await fetch(`${base}/v1/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`[IBKR] ${method} ${path} failed: ${res.status} ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  // The one account in IBKR_ACCOUNT_ID. Empty when not configured, so callers see "no linked account".
  async listAccounts() {
    if (!ibkrGatewayUrl() || !this.accountId) return [];
    // IB wants the accounts list fetched before any other portfolio call in a session.
    await this._request('GET', '/portfolio/accounts');
    return [{ id: this.accountId, name: 'Interactive Brokers' }];
  }

  // Long positions in the account: { symbol, shares, marketValue, account, accountId, currency }.
  async getHoldings() {
    const rows = (await this._request('GET', `/portfolio/${this.accountId}/positions/0`)) ?? [];
    return rows
      .filter((p) => Number(p.position) > 0)
      .map((p) => ({
        symbol: p.ticker || p.contractDesc,
        shares: Number(p.position),
        marketValue: p.mktValue == null ? null : Number(p.mktValue),
        account: this.accountId,
        accountId: this.accountId,
        currency: p.currency ?? null,
      }));
  }

  // Cash per currency from the account ledger, plus a total in the base currency.
  async getBalance() {
    const ledger = (await this._request('GET', `/portfolio/${this.accountId}/ledger`)) ?? {};
    const accounts = Object.entries(ledger)
      .filter(([currency]) => currency !== 'BASE')
      .map(([currency, v]) => ({ account: this.accountId, currency, cash: Number(v?.cashbalance ?? 0) }));
    const total = Number(ledger.BASE?.cashbalance ?? accounts.reduce((s, a) => s + a.cash, 0));
    return { total, accounts };
  }

  // Contract ID for a US stock or ETF ticker. Only an exact symbol match is used.
  async conid(symbol) {
    if (this._conids.has(symbol)) return this._conids.get(symbol);
    const hits = (await this._request('POST', '/iserver/secdef/search', { symbol, secType: 'STK' })) ?? [];
    const match = hits.find((h) => h.symbol === symbol);
    if (!match?.conid) throw new Error(`[IBKR] no contract for ${symbol}`);
    this._conids.set(symbol, Number(match.conid));
    return Number(match.conid);
  }

  // Day market order. IB may first ask for a confirmation (a reply ID); we answer yes, up to three times.
  async placeOrder({ accountId = this.accountId, symbol, side, qty }) {
    if (side !== 'buy' && side !== 'sell') throw new Error(`[IBKR] unknown side ${side}`);
    const session = await this._request('GET', '/iserver/auth/status');
    if (!session?.authenticated) throw new Error('[IBKR] gateway session is not logged in');

    const conid = await this.conid(symbol);
    let res = await this._request('POST', `/iserver/account/${accountId}/orders`, {
      orders: [{ acctId: accountId, conid, orderType: 'MKT', side: side.toUpperCase(), quantity: qty, tif: 'DAY' }],
    });
    for (let i = 0; i < 3 && Array.isArray(res) && res[0]?.id && !res[0]?.order_id; i++) {
      res = await this._request('POST', `/iserver/reply/${res[0].id}`, { confirmed: true });
    }
    const order = Array.isArray(res) ? res[0] : res;
    if (!order?.order_id) throw new Error(`[IBKR] order not placed for ${symbol}`);
    return { id: String(order.order_id) };
  }
}
