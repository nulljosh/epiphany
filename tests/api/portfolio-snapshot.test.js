import { describe, expect, it } from 'vitest';
import { gainPoint, portfolioValue } from '../../server/api/portfolio-snapshot.js';

describe('gainPoint', () => {
  const data = { holdings: [{ symbol: 'AAPL', shares: 2, costBasis: 100 }, { symbol: 'RY.TO', shares: 1, costBasis: 80 }, { symbol: 'XYZ', shares: 1 }] };
  const quotes = [{ symbol: 'AAPL', price: 150 }, { symbol: 'RY.TO', price: 100 }, { symbol: 'CADUSD=X', price: 0.75 }];

  it('totals value and cost in CAD for holdings with a cost basis', () => {
    expect(gainPoint(data, quotes)).toEqual({ market: 500, cost: 346.67 });
  });

  it('records nothing rather than a partial total', () => {
    expect(gainPoint(data, quotes.slice(0, 2))).toBeNull();
    expect(gainPoint(data, quotes.slice(1))).toBeNull();
    expect(gainPoint({}, quotes)).toBeNull();
  });
});

describe('portfolioValue', () => {
  it('prices holdings live, falls back to stored value, adds cash over balance', () => {
    const data = {
      holdings: [{ symbol: 'AAPL', shares: 2 }, { symbol: 'XYZ', shares: 1, marketValue: 40 }],
      accounts: [{ balance: 100 }, { balance: 500, cash: 250 }],
    };
    expect(portfolioValue(data, [{ symbol: 'AAPL', price: 200.005 }])).toBe(790.01);
    expect(portfolioValue({}, [])).toBe(0);
  });
});
