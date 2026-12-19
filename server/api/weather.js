import { applyCors } from './_cors.js';

// MET Norway: free, no key, worldwide, CC BY 4.0, and paid apps are allowed (Open-Meteo's free service is not for
// apps with subscriptions). They ask for an app name in User-Agent and at most four decimals.
const MET = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const CACHE_TTL = 10 * 60 * 1000;
const cache = new Map();

function buildMeta(status, extra = {}) {
  return {
    status,
    updatedAt: new Date().toISOString(),
    ...extra,
  };
}

/** Their picture names ("lightrainshowers_day") as our words, icon and WMO code. */
export function readSymbol(symbol) {
  const name = String(symbol || '').split('_')[0];
  const weight = name.startsWith('heavy') ? 2 : name.startsWith('light') ? 0 : 1;
  const pick = (words, icon, codes) => ({ description: words[weight], icon, code: codes[weight] });
  if (name.includes('thunder')) return { description: 'Thunderstorm', icon: 'storm', code: 95 };
  if (name.includes('sleet')) return pick(['Light sleet', 'Sleet', 'Heavy sleet'], 'snow', [68, 69, 69]);
  if (name.includes('snow')) return pick(['Light snow', 'Snow', 'Heavy snow'], 'snow', [71, 73, 75]);
  if (name.includes('rainshowers')) return pick(['Light showers', 'Showers', 'Heavy showers'], 'showers', [80, 81, 82]);
  if (name.includes('rain')) return pick(['Light rain', 'Rain', 'Heavy rain'], 'rain', [61, 63, 65]);
  return {
    clearsky: { description: 'Clear', icon: 'sun', code: 0 },
    fair: { description: 'Mostly clear', icon: 'partly', code: 1 },
    partlycloudy: { description: 'Partly cloudy', icon: 'partly', code: 2 },
    cloudy: { description: 'Overcast', icon: 'cloud', code: 3 },
    fog: { description: 'Fog', icon: 'fog', code: 45 },
  }[name] || { description: 'Unknown', icon: 'cloud', code: null };
}

/** The weather right now at a point, or a thrown error. */
export async function currentWeather(lat, lon) {
  const res = await fetch(`${MET}?lat=${(+lat).toFixed(2)}&lon=${(+lon).toFixed(2)}`, {
    headers: { 'User-Agent': 'Epiphany/6 epiphany.jaybulb.com' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`MET Norway ${res.status}`);
  const now = (await res.json()).properties?.timeseries?.[0]?.data;
  const d = now?.instant?.details;
  if (d?.air_temperature == null) throw new Error('MET Norway sent no weather');
  return {
    temp: Math.round(d.air_temperature),
    feels_like: null,
    wind: Math.round((d.wind_speed ?? 0) * 3.6), // m/s to km/h
    wind_dir: d.wind_from_direction ?? null,
    ...readSymbol((now.next_1_hours ?? now.next_6_hours)?.summary?.symbol_code),
    humidity: d.relative_humidity == null ? null : Math.round(d.relative_humidity),
    source: 'met-norway',
  };
}

export default async function handler(req, res) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const { lat, lon } = req.query;
  if (!lat || !lon || isNaN(+lat) || isNaN(+lon)) {
    return res.status(400).json({ error: 'lat and lon required' });
  }

  const key = `${(+lat).toFixed(2)},${(+lon).toFixed(2)}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL) {
    res.setHeader('Cache-Control', 'public, max-age=600');
    return res.status(200).json({
      ...cached.data,
      meta: buildMeta('cache', { cached: true, cacheAgeMs: Date.now() - cached.ts }),
    });
  }

  try {
    const data = { ...(await currentWeather(lat, lon)), meta: buildMeta('live') };

    cache.set(key, { ts: Date.now(), data });
    res.setHeader('Cache-Control', 'public, max-age=600');
    return res.status(200).json(data);
  } catch (err) {
    return res.status(200).json({
      error: err.message,
      fallback: true,
      temp: null,
      description: 'Weather unavailable',
      meta: buildMeta('degraded', {
        degraded: true,
        warning: 'Weather data unavailable',
      }),
    });
  }
}
