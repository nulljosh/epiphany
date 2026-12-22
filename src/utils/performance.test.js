import { describe, expect, it } from 'vitest';
import { toSeries, returnBetween, rangeStarts, periodReturns, monthChanges, monthlyReturns, hitRate } from './performance';

const S = toSeries([
  { snapshot_date: '2026-01-31', total_value: 100 },
  { snapshot_date: '2026-02-14', total_value: 110 },
  { snapshot_date: '2026-02-28', total_value: 120 },
  { snapshot_date: '2026-03-31', total_value: 108 },
  { snapshot_date: '2026-04-30', total_value: 129.6 },
]);

describe('performance from daily snapshots', () => {
  it('sorts snapshots oldest first and drops rows without a number', () => {
    expect(toSeries([
      { snapshot_date: '2026-02-01', total_value: '5' },
      { snapshot_date: '2026-01-01', total_value: null },
      { snapshot_date: '2026-01-15', total_value: 3 },
    ])).toEqual([{ date: '2026-01-15', value: 3 }, { date: '2026-02-01', value: 5 }]);
  });

  it('returns a custom range from the last snapshot on or before each end', () => {
    const r = returnBetween(S, '2026-01-31');
    expect(r.percent).toBeCloseTo(0.296);
    expect(r).toMatchObject({ from: '2026-01-31', to: '2026-04-30' });
    expect(returnBetween(S, '2026-02-14', '2026-02-28').percent).toBeCloseTo(1 / 11);
  });

  it('gives no return when the range starts before the history or lands on one day', () => {
    expect(returnBetween(S, '2025-12-01')).toBeNull();
    expect(returnBetween(S, '2026-02-14', '2026-02-20')).toBeNull();
    expect(returnBetween([], '2026-01-01')).toBeNull();
  });

  it('counts 1M, 3M and YTD back from a date, clamping to the month end', () => {
    expect(rangeStarts('2026-03-31')).toEqual({ '1M': '2026-02-28', '3M': '2025-12-31', YTD: '2026-01-01' });
    expect(rangeStarts('2026-05-15')).toEqual({ '1M': '2026-04-15', '3M': '2026-02-15', YTD: '2026-01-01' });
  });

  it('sets the portfolio beside the S&P 500 over 1M, 3M and YTD', () => {
    const P = toSeries([
      { snapshot_date: '2025-12-31', total_value: 100 },
      { snapshot_date: '2026-02-28', total_value: 120 },
      { snapshot_date: '2026-03-31', total_value: 108 },
      { snapshot_date: '2026-04-30', total_value: 129.6 },
    ]);
    const B = toSeries([
      { date: '2025-12-31', close: 100 },
      { date: '2026-02-28', close: 105 },
      { date: '2026-04-30', close: 110 },
    ], 'close', 'date');
    const r = periodReturns(P, B, '2026-04-30');
    expect(r['1M'].portfolio).toBeCloseTo(0.08);
    expect(r['1M'].sp500).toBeCloseTo(110 / 105 - 1);
    expect(r['3M'].portfolio).toBeCloseTo(0.296);
    expect(r['3M'].sp500).toBeCloseTo(0.1);
    expect(r.YTD.portfolio).toBeCloseTo(0.296);
    expect(r.YTD.sp500).toBeCloseTo(0.1);
    expect(periodReturns(P, B, '2026-02-10')['1M'].portfolio).toBeNull();
  });

  it('builds a monthly grid, newest year first, with a gap and a first month left blank', () => {
    const M = toSeries([
      { snapshot_date: '2025-11-30', total_value: 100 },
      { snapshot_date: '2025-12-31', total_value: 110 },
      { snapshot_date: '2026-01-31', total_value: 99 },
    ]);
    const g = monthlyReturns(M);
    expect(g.map((row) => row.year)).toEqual([2026, 2025]);
    expect(g[0].months[0]).toBeCloseTo(-0.1);
    expect(g[0].months.slice(1).every((v) => v === null)).toBe(true);
    expect(g[1].months[11]).toBeCloseTo(0.1);
    expect(g[1].months.slice(0, 11).every((v) => v === null)).toBe(true);
    expect(monthChanges(toSeries([{ snapshot_date: '2026-01-31', total_value: 100 }, { snapshot_date: '2026-03-31', total_value: 120 }]))).toEqual([]);
  });

  it('gives the share of up months, or of months that beat the S&P 500', () => {
    const P = toSeries([
      { snapshot_date: '2025-12-31', total_value: 100 },
      { snapshot_date: '2026-01-31', total_value: 110 },
      { snapshot_date: '2026-02-28', total_value: 99 },
    ]);
    const B = toSeries([
      { date: '2025-12-31', close: 100 },
      { date: '2026-01-31', close: 105 },
      { date: '2026-02-28', close: 90 },
    ], 'close', 'date');
    expect(hitRate(P)).toEqual({ hits: 1, months: 2, rate: 0.5 });
    expect(hitRate(P, B)).toEqual({ hits: 2, months: 2, rate: 1 });
    expect(hitRate(toSeries([{ snapshot_date: '2026-01-31', total_value: 100 }]))).toBeNull();
  });
});
