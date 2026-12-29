import { describe, expect, it } from 'vitest';
import { parseEarningsHistory, parseAnalysts, parseValuation, parseCloses, dailyValuation } from '../../server/api/earnings-history.js';

describe('dailyValuation', () => {
  it('reads closes by exchange day, skipping gaps', () => {
    const ts = (iso) => Date.parse(iso) / 1000;
    const json = { chart: { result: [{ meta: { gmtoffset: 39600 }, timestamp: [ts('2026-12-17T23:00:00Z'), ts('2026-12-20T23:00:00Z')], indicators: { quote: [{ close: [10, null] }] } }] } };
    expect(parseCloses(json)).toEqual([{ date: '2026-12-18', close: 10 }]);
    expect(parseCloses(null)).toEqual([]);
  });

  it('moves the latest reported point by the price, and changes over at the next one', () => {
    const closes = [{ date: '2026-09-29', close: 9 }, { date: '2026-09-30', close: 10 }, { date: '2026-10-01', close: 11 }, { date: '2026-12-21', close: 20 }];
    const points = [{ date: '2026-09-30', value: 100 }, { date: '2026-12-21', value: 190 }];
    expect(dailyValuation(points, closes)).toEqual([{ date: '2026-09-30', value: 100 }, { date: '2026-10-01', value: 110 }, { date: '2026-12-21', value: 190 }]);
  });

  it('does not carry a point past 100 days', () => {
    const closes = [{ date: '2026-06-30', close: 10 }, { date: '2026-12-21', close: 20 }];
    expect(dailyValuation([{ date: '2026-06-30', value: 30 }], closes)).toEqual([{ date: '2026-06-30', value: 30 }]);
  });
});

describe('parseValuation', () => {
  it('joins the quarters and the trailing value, oldest first, skipping gaps', () => {
    const p = (asOfDate, raw) => ({ asOfDate, reportedValue: { raw } });
    const series = (type, points) => ({ meta: { type: [type] }, [type]: points });
    const json = { timeseries: { result: [
      series('trailingMarketCap', [p('2026-12-21', 3e12)]),
      series('quarterlyMarketCap', [p('2026-09-30', 2.8e12), null, p('2026-06-30', 2.5e12)]),
      { meta: { type: ['quarterlyPeRatio'] } },
    ] } };
    expect(parseValuation(json)).toEqual({
      marketCap: [{ date: '2026-06-30', value: 2.5e12 }, { date: '2026-09-30', value: 2.8e12 }, { date: '2026-12-21', value: 3e12 }],
      pe: [],
    });
    expect(parseValuation(null)).toEqual({ marketCap: [], pe: [] });
  });

  it('keeps every year end Yahoo sends, so the long ranges have their oldest bars', () => {
    const points = (dates) => dates.map((asOfDate) => ({ asOfDate, reportedValue: { raw: 1e12 } }));
    const years = Array.from({ length: 10 }, (_, i) => `${2016 + i}-12-31`);
    const quarters = ['2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30'];
    const json = { timeseries: { result: [
      { meta: { type: ['annualMarketCap'] }, annualMarketCap: points(years) },
      { meta: { type: ['quarterlyMarketCap'] }, quarterlyMarketCap: points(quarters) },
    ] } };
    expect(parseValuation(json).marketCap.map((p) => p.date)).toEqual([...years, ...quarters.slice(1)]);
  });
});

describe('parseEarningsHistory', () => {
  it('keeps quarters with both numbers, labels them, and turns surprise into percent', () => {
    const q = (iso, a, e, s) => ({ quarter: { raw: Date.parse(iso) / 1000 }, epsActual: { raw: a }, epsEstimate: { raw: e }, surprisePercent: { raw: s } });
    const json = { quoteSummary: { result: [{ earningsHistory: { history: [
      q('2025-09-30', 1.5, 1.4, 0.0714), q('2025-12-31', 2.1, 2.2, -0.045), { quarter: { raw: 1 } }, q('2026-03-31', 1.6, 1.6, 0), q('2026-06-30', 1.7, 1.5, 0.133),
    ] } }] } };
    const out = parseEarningsHistory(json);
    expect(out.map((r) => r.quarter)).toEqual(['Q3 2025', 'Q4 2025', 'Q1 2026', 'Q2 2026']);
    expect(out[0]).toMatchObject({ actual: 1.5, estimate: 1.4 });
    expect(out[0].surprise).toBeCloseTo(7.14);
    expect(parseEarningsHistory({})).toEqual([]);
  });
});

describe('parseAnalysts', () => {
  it('reads the target, range, count and consensus', () => {
    const json = { quoteSummary: { result: [{ financialData: { targetMeanPrice: { raw: 300 }, targetHighPrice: { raw: 350 }, targetLowPrice: { raw: 200 }, numberOfAnalystOpinions: { raw: 41 }, recommendationKey: 'strong_buy' } }] } };
    expect(parseAnalysts(json)).toEqual({ mean: 300, high: 350, low: 200, count: 41, consensus: 'strong buy' });
    expect(parseAnalysts({ quoteSummary: { result: [{ financialData: { targetMeanPrice: { raw: 1 }, numberOfAnalystOpinions: { raw: 0 } } }] } })).toBeNull();
  });
});
