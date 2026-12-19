import { describe, it, expect, vi, afterEach } from 'vitest';
import { createReqRes } from './_mocks.js';
import weather, { readSymbol } from '../../server/api/weather.js';
import alerts from '../../server/api/weather-alerts.js';

const answer = (symbol) => ({
  ok: true, status: 200,
  json: async () => ({ properties: { timeseries: [{ data: {
    instant: { details: { air_temperature: 4.7, wind_speed: 5, wind_from_direction: 151.1, relative_humidity: 97.7 } },
    next_1_hours: { summary: { symbol_code: symbol } },
  } }] } }),
});

afterEach(() => vi.restoreAllMocks());

describe('weather from MET Norway', () => {
  it('reads their picture names', () => {
    expect(readSymbol('heavyrainshowersandthunder_night').icon).toBe('storm');
    expect(readSymbol('lightrain')).toEqual({ description: 'Light rain', icon: 'rain', code: 61 });
    expect(readSymbol('clearsky_polartwilight').code).toBe(0);
    expect(readSymbol(undefined).description).toBe('Unknown');
  });

  it('answers in the shape the app draws, with the app named', async () => {
    global.fetch = vi.fn().mockResolvedValue(answer('rain'));
    const { req, res } = createReqRes({ method: 'GET', query: { lat: '10.111', lon: '20.222' } });
    await weather(req, res);
    expect(res.data).toMatchObject({ temp: 5, wind: 18, humidity: 98, description: 'Rain', icon: 'rain', source: 'met-norway' });
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toContain('lat=10.11&lon=20.22');
    expect(options.headers['User-Agent']).toContain('Epiphany');
  });

  it('turns a storm overhead into an alert', async () => {
    global.fetch = vi.fn(async (url) => (String(url).includes('met.no') ? answer('rainandthunder') : { ok: false, status: 503 }));
    const { req, res } = createReqRes({ method: 'GET', query: { lat: '11.1', lon: '21.2' } });
    await alerts(req, res);
    expect(res.data.alerts).toHaveLength(1);
    expect(res.data.alerts[0].headline).toBe('Thunderstorm right now');
  });
});
