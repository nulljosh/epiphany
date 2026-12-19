import { describe, it, expect, beforeEach } from 'vitest';
import { visitStock, newsSince } from './stockSeen';

const store = {};
beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
});

describe('visitStock', () => {
  it('returns the visit before this one', () => {
    expect(visitStock('NVDA', 1000)).toBe(0);
    expect(visitStock('NVDA', 5000)).toBe(1000);
    expect(visitStock('AAPL', 6000)).toBe(0);
    expect(visitStock('NVDA', 7000)).toBe(5000);
  });

  it('keeps the 200 most recent', () => {
    for (let i = 1; i <= 205; i++) visitStock(`S${i}`, i);
    expect(visitStock('S1', 999)).toBe(0);
    expect(visitStock('S205', 999)).toBe(205);
  });
});

describe('newsSince', () => {
  const news = [{ publishedAt: '2026-12-18T10:00:00Z' }, { publishedAt: '2026-12-10T10:00:00Z' }, { publishedAt: null }];
  it('counts only stories after the last visit, and none on the first', () => {
    expect(newsSince(news, Date.parse('2026-12-15T00:00:00Z'))).toHaveLength(1);
    expect(newsSince(news, 0)).toHaveLength(0);
  });
});
