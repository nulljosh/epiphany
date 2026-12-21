import { describe, it, expect } from 'vitest';
import { commandMatch } from './commandMatch';

describe('commandMatch', () => {
  it('ranks a prefix over a mention over scattered words', () => {
    expect(commandMatch('app', 'Apple Inc.')).toBe(3);
    expect(commandMatch('inc', 'Apple Inc.')).toBe(2);
    expect(commandMatch('map toggle', 'Toggle Heat Map')).toBe(1);
  });
  it('does not match letters that only happen to be in order', () => {
    expect(commandMatch('apple', 'Appalachian State vs. Middle Tennessee')).toBe(0);
    expect(commandMatch('apple', 'Will Manuel Bompard win the 2027 French presidential election?')).toBe(0);
    expect(commandMatch('  ', 'anything')).toBe(0);
  });
});
