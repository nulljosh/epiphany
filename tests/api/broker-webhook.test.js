import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createReqRes } from './_mocks.js';
import handler from '../../server/api/broker/webhook.js';

const call = async (body, headers = {}) => {
  const { req, res } = createReqRes({ body, headers });
  await handler(req, res);
  return res;
};
const alert = { ticker: 'aapl', action: 'buy', qty: 2 };

describe('broker/webhook', () => {
  beforeEach(() => {
    vi.stubEnv('WEBHOOK_SECRET', 'ws');
    vi.stubEnv('ALPACA_API_KEY', 'key');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ id: 'o1' }) })));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('takes the secret from the body, as TradingView sends it', async () => {
    expect((await call({ ...alert, secret: 'ws' })).statusCode).toBe(200);
    expect((await call(JSON.stringify({ ...alert, secret: 'ws' }))).statusCode).toBe(200);
    const order = JSON.parse(fetch.mock.calls[0][1].body);
    expect(order).toEqual({ symbol: 'AAPL', qty: '2', side: 'buy', type: 'market', time_in_force: 'day' });
  });

  it('still takes the secret from the header', async () => {
    expect((await call(alert, { 'x-webhook-secret': 'ws' })).statusCode).toBe(200);
  });

  it('places nothing on a missing or wrong secret, or a body that is not JSON', async () => {
    expect((await call(alert)).statusCode).toBe(401);
    expect((await call({ ...alert, secret: 'nope' })).statusCode).toBe(401);
    expect((await call('AAPL crossed 200')).statusCode).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });
});
