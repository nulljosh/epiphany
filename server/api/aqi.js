// Air quality from Open-Meteo (free, no key). OpenAQ v2 was shut down and answers 410.
const AQI_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const CACHE_TTL = 10 * 60 * 1000;
const cache = new Map();

async function fetchAQI(lat, lon) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL) {
    return cached.data;
  }

  const url = `${AQI_URL}?latitude=${lat}&longitude=${lon}&current=pm2_5,us_aqi`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'Accept': 'application/json' },
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
    const { current } = await res.json();
    // A model value for the spot asked about, not a station.
    const readings = current?.us_aqi == null ? [] : [{
      id: key, lat, lon, city: 'Around here', parameter: 'PM2.5',
      value: current.pm2_5, unit: 'µg/m³', aqi: Math.round(current.us_aqi), lastUpdated: `${current.time}Z`,
    }];

    cache.set(key, { ts: Date.now(), data: readings });
    return readings;
  } catch (err) {
    clearTimeout(timer);
    console.warn('[aqi] fetch failed:', err.message);
    if (cached) return cached.data;
    return [];
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const { lat, lon } = req.query;
  if (!lat || !lon) return res.status(400).json({ error: 'lat and lon required' });

  const readings = await fetchAQI(parseFloat(lat), parseFloat(lon));
  res.setHeader('Cache-Control', 'public, max-age=600');
  return res.status(200).json({ readings, count: readings.length });
}
