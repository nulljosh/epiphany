import { describe, it, expect, vi, afterEach } from 'vitest';
vi.mock('../../server/api/stocks-shared.js', () => ({ FMP_BASE: '', getFmpApiKey: () => null }));
const { default: handler } = await import('../../server/api/commodities.js');

afterEach(() => vi.unstubAllGlobals());

describe('commodities', () => {
  it("measures today against yesterday's close, not last week's", async () => {
    // Yahoo's chartPreviousClose is the close before the range asked for.
    vi.stubGlobal('fetch', vi.fn(async (url) => ({
      ok: true,
      json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 102, chartPreviousClose: String(url).includes('range=1d') ? 100 : 80 } }] } }),
    })));
    const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { this.body = d; return this; } };
    await handler({ method: 'GET', headers: {}, query: {} }, res);
    expect(res.code).toBe(200);
    expect(res.body.us500.changePercent).toBeCloseTo(2);
    expect(res.body.gold.prevClose).toBe(100);
  });
});
