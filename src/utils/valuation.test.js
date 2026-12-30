import { describe, it, expect } from 'vitest';
import { valuationBars } from './valuation';

const now = new Date('2026-12-21T12:00:00Z');
const point = (date) => ({ date, value: 1 });
const quarters = ['2018-12-31', '2023-12-31', '2024-12-31', '2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30'].map(point);
// Every day of the year up to today.
const days = Array.from({ length: 355 }, (_, i) => point(new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)));
const valuation = { marketCap: quarters, pe: quarters, daily: { marketCap: days, pe: [] } };
const dates = (metric, range) => valuationBars(valuation, metric, range, now).map((p) => p.date);

describe('valuationBars', () => {
  it('follows ranges under a year by day', () => {
    expect(dates('marketCap', 'live')).toEqual(['2026-12-20', '2026-12-21']);
    expect(dates('marketCap', '5d')).toHaveLength(8);
    expect(dates('marketCap', '5d')[0]).toBe('2026-12-14');
    for (const [range, first] of [['1mo', '2026-11-20'], ['3mo', '2026-09-20'], ['6mo', '2026-06-21'], ['ytd', '2026-01-01']]) {
      const shown = dates('marketCap', range);
      expect(shown).toHaveLength(8);
      expect([shown[0], shown.at(-1)]).toEqual([first, '2026-12-21']);
    }
  });

  it('puts the older year ends first', () => {
    const shown = valuationBars({ ...valuation, older: { marketCap: [point('2017-12-31')], pe: [] } }, 'marketCap', 'max', now);
    expect(shown[0].date).toBe('2017-12-31');
  });

  it('shows the past year of quarters when there are no daily figures', () => {
    expect(dates('pe', '1mo')).toEqual(['2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30']);
  });

  it('keeps quarters for a year and one bar a year past two', () => {
    expect(dates('marketCap', '1y')).toEqual(['2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30']);
    expect(dates('marketCap', 'max')).toEqual(['2018-12-31', '2023-12-31', '2024-12-31', '2025-12-31', '2026-09-30']);
  });
});
