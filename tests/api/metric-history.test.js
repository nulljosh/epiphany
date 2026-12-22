import { describe, it, expect } from 'vitest';
import { parseMetricHistory } from '../../server/api/metric-history.js';

const series = (type, rows, currencyCode = 'USD') => ({
  meta: { type: [type] },
  [type]: rows.map(([asOfDate, raw]) => ({ asOfDate, currencyCode, reportedValue: { raw } })),
});
const at = (d) => Date.parse(d) / 1000;

describe('parseMetricHistory', () => {
  it('sums four quarters in a row into trailing EPS, beside the annual figures', () => {
    const out = parseMetricHistory({ timeseries: { result: [
      series('annualDilutedEPS', [['2024-12-31', 4]]),
      series('quarterlyDilutedEPS', [['2025-03-31', 1], ['2025-06-30', 1], ['2025-09-30', 2], ['2025-12-31', 2]]),
      series('quarterlyOrdinarySharesNumber', [['2025-12-31', 100]]),
    ] } });
    expect(out.eps).toEqual([[at('2024-12-31'), 4], [at('2025-12-31'), 6]]);
    expect(out.shares).toEqual([[at('2025-12-31'), 100]]);
  });

  it('skips a run with a missing quarter', () => {
    const out = parseMetricHistory({ timeseries: { result: [
      series('quarterlyDilutedEPS', [['2024-12-31', 1], ['2025-06-30', 1], ['2025-09-30', 1], ['2025-12-31', 1]]),
    ] } });
    expect(out.eps).toEqual([]);
  });

  it('returns nothing for filings in another currency', () => {
    const out = parseMetricHistory({ timeseries: { result: [
      series('annualDilutedEPS', [['2024-12-31', 40]], 'TWD'),
      series('annualOrdinarySharesNumber', [['2024-12-31', 100]]),
    ] } });
    expect(out).toEqual({ shares: [], eps: [] });
  });
});
