import { describe, expect, it, vi } from 'vitest';
import { createReqRes } from './_mocks.js';

vi.mock('../../server/api/_overpass.js', () => ({
  overpassQuery: vi.fn(async query => {
    expect(query).toContain('way["amenity"~');
    expect(query).toContain('relation["landuse"="cemetery"]');
    expect(query).not.toContain('out center 30');
    return { elements: [
      { type: 'way', id: 1, center: { lat: 49.05, lon: -122.66 }, tags: { name: 'Brookswood Secondary School', amenity: 'school' } },
      { type: 'relation', id: 2, center: { lat: 49.06, lon: -122.67 }, tags: { name: 'Local Cemetery', landuse: 'cemetery' } },
    ] };
  }),
}));

describe('local places', () => {
  it('keeps schools mapped as areas and cemeteries in the shared map feed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('other feeds unavailable')));
    const { default: handler } = await import('../../server/api/local-events.js');
    const { req, res } = createReqRes({ method: 'GET', query: { lat: '49.05', lon: '-122.66' } });
    await handler(req, res);
    expect(res.data.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: 'Brookswood Secondary School', category: 'education' }),
      expect.objectContaining({ title: 'Local Cemetery', category: 'cemetery' }),
    ]));
  });

  it('searches from the middle of the cached square, so both edges get places', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('other feeds unavailable')));
    const { overpassQuery } = await import('../../server/api/_overpass.js');
    const { default: handler } = await import('../../server/api/local-events.js');
    overpassQuery.mockClear();
    const { req, res } = createReqRes({ method: 'GET', query: { lat: '50.051', lon: '-120.149' } });
    await handler(req, res);
    const [south, west, north, east] = overpassQuery.mock.calls[0][0].match(/\(([-\d.,]+)\);/)[1].split(',').map(Number);
    for (const lat of [50.05, 50.15]) expect(lat > south && lat < north).toBe(true);
    for (const lon of [-120.15, -120.05]) expect(lon > west && lon < east).toBe(true);
  });

  it('keeps the places it had when the place source times out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubGlobal('fetch', vi.fn(async url => {
      if (!String(url).includes('geosearch')) throw new Error('other feeds unavailable');
      return { ok: true, json: async () => ({ query: { geosearch: [{ pageid: 1, title: 'Langley', lat: 51.1, lon: -121.1 }] } }) };
    }));
    const { overpassQuery } = await import('../../server/api/_overpass.js');
    const { default: handler } = await import('../../server/api/local-events.js');
    const ask = async () => { const { req, res } = createReqRes({ method: 'GET', query: { lat: '51.1', lon: '-121.1' } }); await handler(req, res); return res.data.events.map(e => e.title); };
    expect(await ask()).toContain('Local Cemetery');
    vi.setSystemTime(Date.now() + 10 * 60 * 1000); // past the cache's five minutes
    overpassQuery.mockRejectedValueOnce(new Error('timeout'));
    const after = await ask();
    expect(after).toContain('Langley');
    expect(after).toContain('Local Cemetery');
    vi.useRealTimers();
  });
});
