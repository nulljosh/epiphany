import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const kvStore = vi.hoisted(() => new Map());

vi.mock('../../server/api/_kv.js', () => ({
  getKv: async () => ({
    get: async (key) => kvStore.get(key),
    set: async (key, value) => { kvStore.set(key, value); },
  }),
}));
vi.mock('../../server/api/auth-helpers.js', () => ({
  getSessionUser: async () => ({ userId: 'u1' }),
  errorResponse: (res, status, error) => res.status(status).json({ error }),
}));
vi.mock('../../server/api/gates.js', () => ({ isPro: async () => true }));

import handler from '../../server/api/people-enrich.js';

global.fetch = vi.fn();

describe('People enrich API', () => {
  let statusCode;
  let jsonData;
  let mockReq;
  let mockRes;

  beforeEach(() => {
    vi.clearAllMocks();
    kvStore.clear();
    kvStore.set('people-index:u1', {
      people: [{
        id: 'elon-musk',
        name: 'Elon Musk',
        bio: 'private bio',
        tags: ['private tag'],
        notes: 'private note',
        searchData: {
          results: [{ title: 'Elon Musk - Wikipedia', snippet: 'CEO of Tesla', url: 'https://en.wikipedia.org/wiki/Elon_Musk', displayUrl: 'en.wikipedia.org' }],
        },
      }],
    });
    statusCode = 200;
    jsonData = null;
    mockReq = { method: 'POST', body: { personId: 'elon-musk' }, headers: {} };
    mockRes = {
      status: vi.fn((code) => { statusCode = code; return mockRes; }),
      json: vi.fn((data) => { jsonData = data; return mockRes; }),
      setHeader: vi.fn(),
    };
    process.env.PEOPLE_AI_API_KEY = 'test-ai-key';
    process.env.PEOPLE_AI_BASE_URL = 'https://ai.example.com/v1/';
    process.env.PEOPLE_AI_MODEL = 'test-model';
  });

  afterEach(() => {
    delete process.env.PEOPLE_AI_API_KEY;
    delete process.env.PEOPLE_AI_BASE_URL;
    delete process.env.PEOPLE_AI_MODEL;
  });

  it('rejects non-POST requests', async () => {
    mockReq.method = 'GET';
    await handler(mockReq, mockRes);
    expect(statusCode).toBe(405);
  });

  it.each(['PEOPLE_AI_API_KEY', 'PEOPLE_AI_BASE_URL', 'PEOPLE_AI_MODEL'])('returns 503 and calls nothing when %s is not set', async (name) => {
    delete process.env[name];
    await handler(mockReq, mockRes);
    expect(statusCode).toBe(503);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('returns 422 and sends nothing for a contact with no search results', async () => {
    kvStore.set('people-index:u1', { people: [{ id: 'elon-musk', name: 'Elon Musk', searchData: null }] });
    await handler(mockReq, mockRes);
    expect(statusCode).toBe(422);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('returns 404 for a person this user has not indexed', async () => {
    mockReq.body = { personId: 'nobody' };
    await handler(mockReq, mockRes);
    expect(statusCode).toBe(404);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('asks the model, saves the parsed enrichment, and leaves bio, tags and notes out of the prompt', async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: 'Here you go: {"role":"CEO","company":"Tesla","location":null,"keyFacts":["Founded SpaceX"],"associates":[],"industryTags":["EV"],"sentiment":"mixed"}',
          },
        }],
      }),
    });

    await handler(mockReq, mockRes);

    expect(statusCode).toBe(200);
    expect(jsonData.ok).toBe(true);
    expect(jsonData.enrichment).toMatchObject({
      role: 'CEO',
      company: 'Tesla',
      location: null,
      keyFacts: ['Founded SpaceX'],
      industryTags: ['EV'],
      sentiment: 'mixed',
    });
    expect(jsonData.enrichment.enrichedAt).toBeTruthy();

    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('https://ai.example.com/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer test-ai-key');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('test-model');
    expect(body.messages[1].content).toContain('CEO of Tesla');
    expect(body.messages[1].content).not.toContain('private note');
    expect(body.messages[1].content).not.toContain('private bio');
    expect(body.messages[1].content).not.toContain('private tag');

    const saved = kvStore.get('people-index:u1').people[0];
    expect(saved.enrichment.role).toBe('CEO');
  });

  it('keeps edits made while the AI call was running', async () => {
    global.fetch.mockImplementationOnce(async () => {
      // another request edits the list during the slow AI call
      const current = kvStore.get('people-index:u1');
      kvStore.set('people-index:u1', {
        people: [...current.people, { id: 'jane-doe', name: 'Jane Doe', tags: [] }],
      });
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: '{"role":"Designer"}' } }] }),
      };
    });

    await handler(mockReq, mockRes);

    expect(statusCode).toBe(200);
    const saved = kvStore.get('people-index:u1').people;
    expect(saved.map(p => p.id)).toEqual(['elon-musk', 'jane-doe']);
    expect(saved[0].enrichment.role).toBe('Designer');
    expect(saved[1].enrichment).toBeUndefined();
  });

  it('returns 502 and saves nothing when the model reply is not JSON', async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'I cannot help with that.' } }] }),
    });

    await handler(mockReq, mockRes);

    expect(statusCode).toBe(502);
    expect(kvStore.get('people-index:u1').people[0].enrichment).toBeUndefined();
  });

  it('returns 502 when the AI provider errors', async () => {
    global.fetch.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });

    await handler(mockReq, mockRes);

    expect(statusCode).toBe(502);
    expect(kvStore.get('people-index:u1').people[0].enrichment).toBeUndefined();
  });
});
