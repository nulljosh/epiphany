import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../server/api/stocks-shared.js', () => ({ getYahooCrumb: async () => ({ cookie: 'c', crumb: 'x' }), YAHOO_HEADERS: {}, discardBody: () => {} }));

import handler, { chainVol, quantiles, replay, straddleVol, yearlyVol } from '../../server/api/forecast.js';
import { nCDF } from '../../src/utils/math.js';

const NOW = Date.now() / 1000;
// Seeded normal daily moves at 40% a year.
let seed = 7;
const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const returns = Array.from({ length: 1250 }, () => (0.4 / Math.sqrt(252)) * Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand()));

const quote = (strike, lastPrice, extra = {}) => ({ strike, lastPrice, lastTradeDate: NOW - 3600, bid: 0, ask: 0, ...extra });
const chain = (calls, puts, days = 365) => ({ optionChain: { result: [{ options: [{ expirationDate: NOW + days * 86400, calls, puts }] }] } });

describe('forecast math', () => {
  it('has the middle path grow at the drift less half the variance, and widens with time', () => {
    expect(quantiles(100, 0.4, 1)[2]).toBeCloseTo(100, 6); // 8% drift less 0.4 squared over 2
    const [a, b, c, d, e] = quantiles(100, 0.4, 1);
    expect([a, b, c, d, e]).toEqual([a, b, c, d, e].toSorted((x, y) => x - y));
    expect(quantiles(100, 0.4, 5)[4]).toBeGreaterThan(e);
  });

  it('gets the volatility back from Black-Scholes prices', () => {
    const call = 100 * (nCDF(0.25) - nCDF(-0.25)); // at the money, no rate, 50%, one year
    expect(straddleVol(call, call, 100, 1)).toBeCloseTo(0.5, 1);
  });

  it('replays past days into about the same range as the formula, the same way every time', () => {
    const r = replay(100, returns, 252);
    const [low, , mid, , high] = quantiles(100, yearlyVol(returns, 252), 1);
    expect(Math.abs(r.mid / mid - 1)).toBeLessThan(0.08);
    expect(Math.abs(r.low / low - 1)).toBeLessThan(0.15);
    expect(Math.abs(r.high / high - 1)).toBeLessThan(0.15);
    expect(replay(100, returns, 252)).toEqual(r);
  });

  it('reads the nearest strike, preferring the mid price, and refuses stale or one sided quotes', () => {
    const json = chain([quote(100, 1, { bid: 19, ask: 21 }), quote(150, 5)], [quote(100, 20), quote(150, 55)]);
    expect(chainVol(json, 101)).toBeCloseTo(40 / (Math.sqrt(2 / Math.PI) * 101), 3);
    const stale = { lastTradeDate: NOW - 30 * 86400 };
    expect(chainVol(chain([quote(100, 20, stale)], [quote(100, 20)]), 100)).toBeNull();
    expect(chainVol(chain([quote(100, 20)], [quote(150, 20)]), 100)).toBeNull();
    expect(chainVol(null, 100)).toBeNull();
  });
});

describe('forecast endpoint', () => {
  const chartOf = (rets) => {
    let p = 100;
    const close = [p, ...rets.map((r) => (p *= Math.exp(r)))];
    const timestamp = close.map((_, i) => Math.round(NOW - (close.length - 1 - i) * 86400 * 1.45));
    return { chart: { result: [{ meta: { regularMarketPrice: 100, currency: 'USD' }, timestamp, indicators: { quote: [{ close }] } }] } };
  };
  const serve = (chart, options) => {
    global.fetch = vi.fn(async (url) => ({
      ok: true,
      json: async () => (String(url).includes('/chart/') ? chart
        : String(url).includes('date=') ? options
        : { optionChain: { result: [{ expirationDates: options ? [Math.round(NOW + 30 * 86400)] : [] }] } }),
    }));
  };
  const call = async (symbol) => {
    const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader() { return this; } };
    await handler({ query: { symbol } }, res);
    return res;
  };
  beforeEach(() => vi.resetAllMocks());

  it('gives three horizons priced by options, with a replay', async () => {
    serve(chartOf(returns), chain([quote(100, 16)], [quote(100, 16)]));
    const { code, body } = await call('nvda');
    expect(code).toBe(200);
    expect(body.symbol).toBe('NVDA');
    expect(body.horizons.map((h) => [h.key, h.source, h.points.length])).toEqual([['1m', 'options', 25], ['1y', 'options', 25], ['5y', 'options', 25]]);
    expect(body.horizons[1].points[0]).toEqual([100, 100, 100, 100, 100]);
    expect(body.horizons[1].replay.low).toBeLessThan(body.horizons[1].replay.high);
  });

  it('falls back to past volatility without options, and skips the replay for a young stock', async () => {
    serve(chartOf(returns.slice(0, 26)), null);
    const { code, body } = await call('ANT');
    expect(code).toBe(200);
    expect(body.days).toBe(27);
    expect(body.horizons.every((h) => h.source === 'history' && h.replay === null)).toBe(true);
  });

  it('refuses a bad symbol and too little history', async () => {
    serve(chartOf(returns.slice(0, 5)), null);
    expect((await call('a b')).code).toBe(400);
    expect((await call('NEW')).code).toBe(404);
  });
});
