import { describe, it, expect } from 'vitest';
import { groupSpending, spendGroup, SPEND_GROUPS } from './spendGroups';
import { categorizeTransaction } from '../../server/api/statements-shared';

describe('groupSpending', () => {
  it('rolls small categories into plain groups, biggest first', () => {
    const { rows, unsorted } = groupSpending({ food: 100, starbucks: 30, coffee: 20, vape: 40, etransfer_friends: 60, uncategorized: 500, other: 10, refund: 0 });
    expect(rows.map((r) => [r.name, r.amount])).toEqual([['Food', 150], ['Transfers', 60], ['Fun', 40]]);
    expect(rows[0].share).toBe(0.6);       // of the 250 that is sorted, not of 760
    expect(unsorted).toBe(510);
  });

  it('is empty, not NaN, when nothing is sorted', () => {
    expect(groupSpending({ uncategorized: 5 })).toEqual({ rows: [], unsorted: 5 });
    expect(groupSpending()).toEqual({ rows: [], unsorted: 0 });
  });

  it('gives every group its own colour', () => {
    expect(new Set(SPEND_GROUPS.map((g) => g.color)).size).toBe(SPEND_GROUPS.length);
  });

  it('knows every category the statement reader can hand out', () => {
    const samples = ['INTERAC e-Transfer', 'ABM withdrawal', 'Account transfer', 'Starbucks', 'Telus', 'Best Buy', 'BC Liquor', 'Subway', 'Costco',
      'Shoppers', 'Tim Horton', 'Netflix', 'Dollarama', 'Vape Street', 'Cannabis', 'Claude', 'Compass', 'Chevron', 'Homes Alive', 'Coin laundry',
      'Club 16', 'BCLC', 'Lordco', 'Accounting', 'Dentist', 'Insurance Co', 'Cineplex'];
    for (const s of samples) expect([s, spendGroup(categorizeTransaction(s))]).toEqual([s, expect.any(String)]);
  });
});
