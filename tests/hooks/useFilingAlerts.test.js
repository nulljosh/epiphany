import { describe, it, expect, beforeEach } from 'vitest';
import { newFilings, rememberFilings } from '../../src/hooks/useFilingAlerts.js';

describe('filing alerts', () => {
  beforeEach(() => localStorage.clear());

  it('flags only a filing that replaced one already seen', () => {
    const pilots = [{ id: 'a', filing: 'a/2' }, { id: 'b', filing: 'b/1' }, { id: 'c', filing: 'c/1' }];
    expect(newFilings(pilots, { a: 'a/1', b: 'b/1' }).map(p => p.id)).toEqual(['a']);
  });

  it('keeps the record of an investor missing from a partial answer', () => {
    rememberFilings([{ id: 'a', filing: 'a/1' }, { id: 'b', filing: 'b/1' }]);
    rememberFilings([{ id: 'a', filing: 'a/2' }]);
    expect(JSON.parse(localStorage.getItem('epiphany_filings_seen'))).toEqual({ a: 'a/2', b: 'b/1' });
  });
});
