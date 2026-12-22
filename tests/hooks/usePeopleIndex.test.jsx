import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePeopleIndex } from '../../src/hooks/usePeopleIndex.js';

describe('usePeopleIndex', () => {
  beforeEach(() => {
    global.fetch = vi.fn(async (url, opts) => {
      const person = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ ok: true, person: { ...person, id: person.name.toLowerCase() } }) };
    });
  });

  it('keeps every newly indexed person, each with the id the server gave it', async () => {
    const { result } = renderHook(() => usePeopleIndex(false));
    await act(async () => { await result.current.upsert({ name: 'Ada' }); });
    await act(async () => { await result.current.upsert({ name: 'Grace' }); });
    expect(result.current.people.map(p => p.id)).toEqual(['grace', 'ada']);
  });
});
