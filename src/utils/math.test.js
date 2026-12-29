import { describe, it, expect } from 'vitest';
import { formatPrice, calcFibTargets } from './math';

describe('formatPrice', () => {
  it('should format small numbers correctly', () => {
    expect(formatPrice(1.23)).toBe('1.2300');
    expect(formatPrice(12.34)).toBe('12.34');
    expect(formatPrice(123.45)).toBe('123');
  });

  it('should format large numbers with K suffix', () => {
    expect(formatPrice(1234)).toBe('1.2K');
    expect(formatPrice(12345)).toBe('12.3K');
    expect(formatPrice(123456)).toBe('123.5K');
  });

  it('should format very large numbers correctly', () => {
    const result = formatPrice(1234567);
    expect(result).toContain('K'); // Above 10K gets K suffix
  });

  it('should handle zero and negative numbers', () => {
    expect(formatPrice(0).startsWith('0')).toBe(true);
    expect(formatPrice(-123)).toBe('-123');
    expect(formatPrice(-1234)).toBe('-1.2K');
  });
});

describe('calcFibTargets', () => {
  it('should calculate Fibonacci extension levels correctly', () => {
    const result = calcFibTargets(100, 80, 120);

    expect(result).toHaveProperty('fib236');
    expect(result).toHaveProperty('fib382');
    expect(result).toHaveProperty('fib618');
    expect(result).toHaveProperty('fib100');
    expect(result).toHaveProperty('fib1618');

    // All extension levels should be above spot
    expect(result.fib236).toBeGreaterThan(100);
    expect(result.fib382).toBeGreaterThan(100);
    expect(result.fib618).toBeGreaterThan(100);
  });

  it('should handle edge cases', () => {
    const result = calcFibTargets(100, 100, 100);
    expect(result.fib236).toBeDefined();
    expect(result.fib382).toBeDefined();
    expect(result.fib236).toBe(100); // No range means no extension
  });

  it('should handle invalid inputs gracefully', () => {
    const result = calcFibTargets(null, null, null);
    expect(result).toBeDefined();
    expect(typeof result).toBe('object');
  });
});
