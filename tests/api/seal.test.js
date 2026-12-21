import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { toStored, fromStored } from '../../server/api/_seal.js';
import { withoutBankRows } from '../../server/api/bank.js';

const rows = [{ description: 'TIM HORTONS', amount: -4 }];
beforeEach(() => { process.env.PLAID_TOKEN_KEY = 'k'; });
afterEach(() => { delete process.env.PLAID_TOKEN_KEY; });

describe('bank data at rest', () => {
  it('stores bank records and statements unreadable, and reads them back', () => {
    for (const k of ['statements:u1', 'bank:u1']) {
      const stored = toStored(k, rows);
      expect(JSON.stringify(stored)).not.toContain('HORTONS');
      expect(fromStored(k, stored)).toEqual(rows);
    }
  });
  it('leaves other keys, the lock and older plain records alone', () => {
    expect(toStored('portfolio:u1', rows)).toEqual(rows);
    expect(toStored('bank:lock:u1', 1)).toBe(1);
    expect(fromStored('statements:u1', rows)).toEqual(rows);
    expect(fromStored('statements:u1', null)).toBe(null);
  });
  it('fails loudly with the wrong secret instead of reading as empty', () => {
    const stored = toStored('statements:u1', rows);
    process.env.PLAID_TOKEN_KEY = 'other';
    expect(() => fromStored('statements:u1', stored)).toThrow();
  });
  it('keeps linked bank rows out of a saved portfolio', () => {
    const data = { accounts: [{ name: 'TFSA' }, { name: 'RBC 1' }, { name: 'x', source: 'bank' }], holdings: [{ symbol: 'RY', account: 'RBC 1' }, { symbol: 'V' }] };
    const out = withoutBankRows(data, { accounts: [{ name: 'RBC 1' }] });
    expect(out.accounts.map((a) => a.name)).toEqual(['TFSA']);
    expect(out.holdings.map((h) => h.symbol)).toEqual(['V']);
  });
});
