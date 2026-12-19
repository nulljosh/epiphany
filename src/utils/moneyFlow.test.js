import { describe, it, expect } from 'vitest';
import { moneyFlow, moneyInFor } from './moneyFlow';

const rows = [{ name: 'Housing', amount: 900, color: '#1' }, { name: 'Food', amount: 300, color: '#2' }, { name: 'Health', amount: 4, color: '#3' }];
const sum = (list, key) => list.reduce((s, n) => s + n[key], 0);

describe('moneyFlow', () => {
  it('both sides add up when money is left over', () => {
    const f = moneyFlow(2000, { rows, unsorted: 96 });
    expect(f.left).toBe(700);
    expect(f.targets.map((n) => n.name)).toEqual(['Housing', 'Food', 'Health', 'Not sorted yet', 'Left over']);
    expect(sum(f.targets, 'amount')).toBe(2000);
    expect(sum(f.targets, 'h')).toBeCloseTo(sum(f.sources, 'h'));
  });

  it('both sides add up when more went out than came in', () => {
    const f = moneyFlow(1000, { rows, unsorted: 0 });
    expect(f.sources.map((n) => [n.name, n.amount])).toEqual([['Money in', 1000], ['Over what came in', 204]]);
    expect(f.targets.some((n) => n.name === 'Left over')).toBe(false);
    expect(sum(f.targets, 'h')).toBeCloseTo(sum(f.sources, 'h'));
  });

  it('gives every label its own line', () => {
    const mids = moneyFlow(2000, { rows, unsorted: 1 }).targets.map((n) => n.mid);
    for (let i = 1; i < mids.length; i++) expect(mids[i] - mids[i - 1]).toBeGreaterThanOrEqual(20);
  });

  it('is nothing when nothing moved', () => {
    expect(moneyFlow(0, { rows: [], unsorted: 0 })).toBe(null);
  });

  it('finds the month by its label', () => {
    const cashflow = [{ month: '2026-10', in: 5, out: 1 }, { month: '2026-11', in: 2400, out: 1200 }];
    expect(moneyInFor('Nov 2026', cashflow)).toBe(2400);
    expect(moneyInFor('Dec 2026', cashflow)).toBe(0);
  });
});
