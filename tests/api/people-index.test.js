import { describe, it, expect, beforeEach, vi } from 'vitest';

const store = vi.hoisted(() => new Map());

vi.mock('../../server/api/gates.js', () => ({ isPro: async () => true }));
vi.mock('../../server/api/_kv.js', () => ({
  getKv: async () => ({
    get: async (key) => store.get(key) ?? null,
    set: async (key, value) => { store.set(key, value); },
  }),
}));
vi.mock('../../server/api/auth-helpers.js', () => ({
  getSessionUser: async () => ({ userId: 'u1' }),
  errorResponse: (res, status, error) => res.status(status).json({ error }),
}));

import handler from '../../server/api/people-index.js';
import importPeople from '../../server/api/people-import.js';

async function index(body) {
  const res = { status: () => res, json: (data) => data };
  return handler({ method: 'POST', query: {}, headers: {}, body }, res);
}

describe('People index API', () => {
  beforeEach(() => store.clear());

  it('keeps people whose names have no Latin letters apart', async () => {
    await index({ name: '宮崎駿' });
    await index({ name: '黒澤明' });
    expect(store.get('people-index:u1').people.map(p => p.id)).toEqual(['黒澤明', '宮崎駿']);
  });

  it('updates an older record with an empty id in place, keeping its id and notes', async () => {
    store.set('people-index:u1', { people: [{ id: '', name: '宮崎駿', notes: 'director' }] });
    await index({ name: '宮崎駿' });
    const { people } = store.get('people-index:u1');
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ id: '', notes: 'director' });
  });

  it('imports a contact onto an older record with an empty id instead of copying it', async () => {
    store.set('people-index:u1', { people: [{ id: '', name: '宮崎駿', notes: 'director', tags: [], socials: [], relationships: [] }] });
    const res = { status: () => res, json: (data) => data };
    await importPeople({ method: 'POST', query: {}, headers: {}, body: [{ name: '宮崎駿', email: 'hm@example.com' }] }, res);
    const { people } = store.get('people-index:u1');
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ id: '', notes: 'director' });
  });

  it('does not drop older records that share a key when importing', async () => {
    store.set('people-index:u1', { people: [{ id: '', name: '宮崎駿' }, { id: '', name: '宮崎駿' }] });
    const res = { status: () => res, json: (data) => data };
    await importPeople({ method: 'POST', query: {}, headers: {}, body: [{ name: '宮崎駿' }] }, res);
    expect(store.get('people-index:u1').people).toHaveLength(2);
  });
});
