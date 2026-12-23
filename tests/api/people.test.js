import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../server/api/gates.js', () => ({ isPro: async () => true }));

import handler from '../../server/api/people.js';

global.fetch = vi.fn();

function makeGoogleResult(title, link, snippet = '') {
  return {
    title,
    snippet,
    link,
    displayLink: new URL(link).hostname,
    pagemap: {},
  };
}

describe('People API', () => {
  let mockReq;
  let mockRes;
  let jsonData;
  let statusCode;

  beforeEach(() => {
    vi.clearAllMocks();
    jsonData = null;
    statusCode = 200;

    mockReq = {
      query: { q: 'Elon Musk' },
      headers: {}
    };

    mockRes = {
      status: vi.fn((code) => { statusCode = code; return mockRes; }),
      json: vi.fn((data) => { jsonData = data; return mockRes; }),
      setHeader: vi.fn()
    };

    // Set env for Google CSE
    process.env.GOOGLE_CSE_KEY = 'test-key';
    process.env.GOOGLE_CSE_ID = 'test-cx';
  });

  it('sends Wikipedia a User-Agent, and tries again after an empty answer', async () => {
    delete process.env.GOOGLE_CSE_KEY;
    mockReq.query.q = 'Nobody Yet';
    global.fetch.mockResolvedValueOnce({ ok: false, status: 403 });
    await handler(mockReq, mockRes);
    expect(jsonData.resultCount).toBe(0);
    expect(global.fetch.mock.calls[0][1].headers['User-Agent']).toMatch(/Epiphany/);

    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ query: { search: [{ title: 'Nobody Yet', snippet: 'x' }] } }) });
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    await handler(mockReq, mockRes);
    expect(jsonData.resultCount).toBe(1);
  });

  it('without a key, puts the matching person first with their photo and accounts', async () => {
    delete process.env.GOOGLE_CSE_KEY;
    mockReq.query.q = 'Ada Example';
    const account = (value, extra = {}) => ({ rank: 'normal', mainsnak: { datavalue: { value } }, ...extra });
    global.fetch.mockImplementation(async (url) => {
      const { hostname, searchParams } = new URL(url);
      const reply = (data) => ({ ok: true, json: async () => data });
      if (hostname === 'en.wikipedia.org') {
        if (searchParams.get('prop') === 'pageimages') return reply({ query: { pages: { 1: { thumbnail: { source: 'https://example.com/other.jpg' } } } } });
        return reply({ query: { search: [{ title: 'Example Company', snippet: 'a company' }, { title: 'Ada Example', snippet: 'an article' }] } });
      }
      if (searchParams.get('action') === 'query') return reply({ query: { search: [{ title: 'Q1' }, { title: 'Q2' }] } });
      if (searchParams.get('action') === 'wbgetentities') {
        return reply({ entities: {
          Q1: { id: 'Q1', labels: { en: { value: 'Bob Other' } }, descriptions: { en: { value: 'worked with Ada Example' } } },
          Q2: { id: 'Q2', labels: { en: { value: 'Ada M. Example' } }, descriptions: { en: { value: 'engineer' } }, sitelinks: { enwiki: { title: 'Ada Example' } } },
        } });
      }
      return reply({ claims: {
        P18: [account('Ada Example.jpg')],
        P2002: [account('old_ada', { qualifiers: { P582: [{}] } }), account('ada')],
        P2037: [account('ada-dev')],
      } });
    });
    try {
      await handler(mockReq, mockRes);
    } finally {
      global.fetch.mockReset();
    }

    expect(jsonData.results.map(r => r.title)).toEqual(['Ada M. Example', 'Example Company']);
    expect(jsonData.results[0].snippet).toBe('engineer');
    expect(jsonData.primaryImage).toBe('https://commons.wikimedia.org/wiki/Special:FilePath/Ada%20Example.jpg?width=200');
    expect(jsonData.socialLinks.map(l => [l.platform, l.username])).toEqual([['twitter', 'ada'], ['github', 'ada-dev']]);
  });

  it('returns structured results from Google CSE', async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        items: [
          makeGoogleResult('Elon Musk - Wikipedia', 'https://en.wikipedia.org/wiki/Elon_Musk', 'CEO of Tesla'),
          makeGoogleResult('Elon Musk (@elonmusk)', 'https://twitter.com/elonmusk', 'Official account'),
        ]
      })
    });

    await handler(mockReq, mockRes);

    expect(statusCode).toBe(200);
    expect(jsonData.query).toBe('Elon Musk');
    expect(jsonData.results.length).toBe(2);
    expect(jsonData.results[0].title).toBe('Elon Musk - Wikipedia');
    expect(jsonData.resultCount).toBe(2);
  });

  it('uses Brave Search when its key is set and maps the results', async () => {
    process.env.BRAVE_SEARCH_API_KEY = 'test-brave-key';
    try {
      mockReq.query = { q: 'Brave Test Person' };
      global.fetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          web: {
            results: [
              {
                title: 'Elon Musk - Wikipedia',
                url: 'https://en.wikipedia.org/wiki/Elon_Musk',
                description: '<strong>CEO</strong> of Tesla',
                meta_url: { hostname: 'en.wikipedia.org' },
                thumbnail: { src: 'https://example.com/musk.jpg' },
              },
              {
                title: 'Elon Musk (@elonmusk)',
                url: 'https://x.com/elonmusk',
                description: 'Official account',
                meta_url: { hostname: 'x.com' },
              },
            ],
          },
        }),
      });

      await handler(mockReq, mockRes);

      expect(global.fetch.mock.calls[0][0]).toContain('api.search.brave.com');
      expect(global.fetch.mock.calls[0][1].headers['X-Subscription-Token']).toBe('test-brave-key');
      expect(jsonData.results[0].snippet).toBe('CEO of Tesla');
      expect(jsonData.results[0].displayUrl).toBe('en.wikipedia.org');
      expect(jsonData.primaryImage).toBe('https://example.com/musk.jpg');
      expect(jsonData.socialLinks.map(l => l.platform)).toContain('twitter');
    } finally {
      delete process.env.BRAVE_SEARCH_API_KEY;
    }
  });

  it('detects social links from results', async () => {
    mockReq.query = { q: 'Social Test Person' };
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        items: [
          makeGoogleResult('Twitter', 'https://twitter.com/elonmusk'),
          makeGoogleResult('LinkedIn', 'https://www.linkedin.com/in/elonmusk'),
          makeGoogleResult('GitHub', 'https://github.com/elonmusk'),
        ]
      })
    });

    await handler(mockReq, mockRes);

    expect(jsonData.socialLinks.length).toBe(3);
    const platforms = jsonData.socialLinks.map(l => l.platform);
    expect(platforms).toContain('twitter');
    expect(platforms).toContain('linkedin');
    expect(platforms).toContain('github');
  });

  it('extracts usernames from social URLs', async () => {
    mockReq.query = { q: 'Username Test Person' };
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        items: [
          makeGoogleResult('Twitter', 'https://twitter.com/elonmusk'),
          makeGoogleResult('LinkedIn', 'https://www.linkedin.com/in/satyanadella'),
        ]
      })
    });

    await handler(mockReq, mockRes);

    const twitter = jsonData.socialLinks.find(l => l.platform === 'twitter');
    expect(twitter.username).toBe('elonmusk');
    const linkedin = jsonData.socialLinks.find(l => l.platform === 'linkedin');
    expect(linkedin.username).toBe('satyanadella');
  });

  it('returns 400 for missing query', async () => {
    mockReq.query = {};

    await handler(mockReq, mockRes);

    expect(statusCode).toBe(400);
  });

  it('falls back to DuckDuckGo when Google fails', async () => {
    mockReq.query = { q: 'DuckDuckGo Fallback Person' };
    global.fetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
    });
    // DuckDuckGo fallback
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        Heading: 'Elon Musk',
        Abstract: 'CEO of Tesla and SpaceX',
        AbstractURL: 'https://en.wikipedia.org/wiki/Elon_Musk',
        AbstractSource: 'Wikipedia',
        RelatedTopics: [],
      })
    });

    await handler(mockReq, mockRes);

    expect(statusCode).toBe(200);
    expect(jsonData.results.length).toBeGreaterThan(0);
  });

  it('handles empty results gracefully', async () => {
    mockReq.query = { q: 'Empty Results Nobody' };
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ items: [] })
    });

    await handler(mockReq, mockRes);

    expect(statusCode).toBe(200);
    expect(jsonData.results).toEqual([]);
    expect(jsonData.socialLinks).toEqual([]);
  });

  it('deduplicates social platforms', async () => {
    mockReq.query = { q: 'Dedup Test Person' };
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        items: [
          makeGoogleResult('X profile', 'https://x.com/elonmusk'),
          makeGoogleResult('Twitter', 'https://twitter.com/elonmusk'),
        ]
      })
    });

    await handler(mockReq, mockRes);

    // x.com and twitter.com both map to "twitter" -- should only appear once
    const twitterLinks = jsonData.socialLinks.filter(l => l.platform === 'twitter');
    expect(twitterLinks.length).toBe(1);
  });

  it('finds primary image from pagemap', async () => {
    mockReq.query = { q: 'Image Test Person' };
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        items: [{
          title: 'Test',
          snippet: 'Test snippet',
          link: 'https://example.com',
          displayLink: 'example.com',
          pagemap: {
            cse_image: [{ src: 'https://example.com/photo.jpg' }]
          }
        }]
      })
    });

    await handler(mockReq, mockRes);

    expect(jsonData.primaryImage).toBe('https://example.com/photo.jpg');
  });
});
