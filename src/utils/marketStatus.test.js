import { describe, it, expect } from 'vitest';
import { marketStatus } from './marketStatus.js';

// 2026-12-16 is a Wednesday; New York is UTC-5 in December.
const at = (hhmm) => new Date(`2026-12-16T${hhmm}:00-05:00`);

describe('marketStatus', () => {
  it('reads the session from the New York clock', () => {
    expect(marketStatus(at('03:59')).key).toBe('closed');
    expect(marketStatus(at('04:00')).key).toBe('pre');
    expect(marketStatus(at('09:29')).key).toBe('pre');
    expect(marketStatus(at('09:30')).key).toBe('open');
    expect(marketStatus(at('15:59')).key).toBe('open');
    expect(marketStatus(at('16:00')).key).toBe('post');
    expect(marketStatus(at('20:00')).key).toBe('closed');
  });
  it('is closed at the weekend', () => {
    expect(marketStatus(new Date('2026-12-19T12:00:00-05:00')).key).toBe('closed');
  });
});
