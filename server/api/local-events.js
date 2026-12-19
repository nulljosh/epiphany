// Local events endpoint: PredictHQ (primary) + free fallbacks for universal coverage
import { overpassQuery } from './_overpass.js';
// Fallbacks: Wikipedia GeoSearch (multi-point), OSM venues, Eventbrite, news RSS

import { getKv } from './_kv.js';
import { UA } from './_ua.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
const KV_TTL_SEC = 24 * 60 * 60; // stale entries are served instantly while a background refresh runs
const refreshing = new Set();
const TIMEOUT_MS = 8000;
const cache = new Map();

function buildMeta(status, extra = {}) {
  return {
    status,
    updatedAt: new Date().toISOString(),
    ...extra,
  };
}

async function fetchWithTimeout(url, headers = {}, ms = TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': UA, ...headers } });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function fetchText(url, ms = TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

function severityFromCategory(category) {
  const high = ['disasters', 'terror', 'severe-weather'];
  const medium = ['sports', 'concerts', 'festivals', 'conferences'];
  if (high.includes(category)) return 'high';
  if (medium.includes(category)) return 'medium';
  return 'low';
}

// PredictHQ (primary, requires API key)
async function fetchPredictHQ(lat, lon, radius, apiKey) {
  const now = new Date().toISOString().split('T')[0];
  const weekLater = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const url = `https://api.predicthq.com/v1/events/?within=${radius}@${lat},${lon}&active.gte=${now}&active.lte=${weekLater}&limit=50&sort=rank`;

  const data = await fetchWithTimeout(url, {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  });

  return (data.results || [])
    .filter(e => e.location && e.location.length === 2)
    .map(e => ({
      lat: e.location[1], lng: e.location[0], type: 'local-event', kind: 'event',
      category: e.category || 'event', title: e.title || 'Local event',
      severity: severityFromCategory(e.category),
      timestamp: e.start || new Date().toISOString(),
      attendees: e.phq_attendance || null, rank: e.rank || 0, source: 'predicthq',
      description: e.description || null,
    }));
}

// Eventbrite public search (no API key needed for public events)
async function fetchEventbrite(lat, lon) {
  const events = [];
  try {
    const data = await fetchWithTimeout(
      `https://www.eventbriteapi.com/v3/events/search/?location.latitude=${lat}&location.longitude=${lon}&location.within=25km&expand=venue&sort_by=date`,
      { Accept: 'application/json' }
    );
    for (const e of (data.events || [])) {
      const venue = e.venue;
      if (!venue?.latitude || !venue?.longitude) continue;
      events.push({
        lat: parseFloat(venue.latitude), lng: parseFloat(venue.longitude),
        type: 'local-event', kind: 'event', category: 'community',
        title: e.name?.text || 'Event',
        severity: 'low',
        timestamp: e.start?.utc || new Date().toISOString(),
        source: 'eventbrite',
        description: e.description?.text?.slice(0, 200) || null,
        venue: venue.name || null,
        image: e.logo?.url || null,
      });
    }
  } catch { /* Eventbrite unavailable */ }
  return events;
}

// Wikipedia GeoSearch with multi-point coverage for suburban areas
// gsradius caps at 10000m, so query multiple offsets for wider coverage
async function fetchWikipediaPlaces(lat, lon) {
  const offsets = [
    [0, 0],
    [0.05, 0], [-0.05, 0],
    [0, 0.05], [0, -0.05],
  ];

  const fetchers = offsets.map(([dLat, dLon]) => fetchWikipediaSingle(lat + dLat, lon + dLon));
  const results = await Promise.all(fetchers.map(f => f.catch(() => [])));
  const all = results.flat();

  // Deduplicate by page title
  const seen = new Set();
  return all.filter(e => {
    if (seen.has(e.title)) return false;
    seen.add(e.title);
    return true;
  });
}

async function fetchWikipediaSingle(lat, lon) {
  const events = [];
  try {
    // Get places with extracts for richer detail
    const geoUrl = `https://en.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${lat}|${lon}&gsradius=10000&gslimit=50&format=json`;
    const geoData = await fetchWithTimeout(geoUrl, {}, 6000);
    const pages = geoData.query?.geosearch || [];

    // Batch fetch full intros + lead images for all found pages.
    // exintro+exchars (not exsentences) avoids truncating on abbreviation periods
    // like "(pop. approx.)"; pageimages adds a photo in the same request.
    const pageIds = pages.map(p => p.pageid).slice(0, 20);
    let extracts = {};
    if (pageIds.length > 0) {
      try {
        const extractUrl = `https://en.wikipedia.org/w/api.php?action=query&pageids=${pageIds.join('|')}&prop=extracts|pageimages&exintro&explaintext&exchars=600&piprop=thumbnail|original&pithumbsize=480&format=json`;
        const extractData = await fetchWithTimeout(extractUrl, {}, 6000);
        extracts = extractData.query?.pages || {};
      } catch { /* extracts optional */ }
    }

    for (const place of pages) {
      const page = extracts[place.pageid];
      const extract = page?.extract || null;
      const image = page?.original?.source || page?.thumbnail?.source || null;
      events.push({
        lat: place.lat, lng: place.lon, type: 'local-event', kind: 'place',
        category: 'place',
        title: place.title,
        venue: place.title,
        severity: 'low',
        timestamp: new Date().toISOString(),
        source: 'wikipedia',
        description: extract,
        image,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(place.title.replace(/ /g, '_'))}`,
      });
    }
  } catch { /* Wikipedia unavailable */ }
  return events;
}

// OSM places shared by the web and native maps. Schools and cemeteries are
// commonly mapped as areas, so query nodes, ways, and relations alike.
async function fetchOSMVenues(lat, lon) {
  const events = [];
  const delta = 0.1; // the 0.1 degree cache square plus half a square past each edge
  const bb = `${lat - delta},${lon - delta},${lat + delta},${lon + delta}`;
  const tags = [
    '["amenity"~"^(community_centre|theatre|cinema|library|arts_centre|marketplace|school|university|college|grave_yard)$"]',
    '["landuse"="cemetery"]',
    '["tourism"~"^(museum|gallery|attraction|viewpoint|zoo|aquarium)$"]',
    '["leisure"~"^(park|sports_centre|stadium|swimming_pool|ice_rink)$"]',
  ];
  const query = `[out:json][timeout:15];(` +
    tags.flatMap(tag => ['node', 'way', 'relation'].map(type => `${type}${tag}(${bb});`)).join('') +
    `);out center;`;

  try {
    const json = await overpassQuery(query, 20000);

    for (const el of (json.elements || [])) {
      const elLat = el.center?.lat ?? el.lat;
      const elLon = el.center?.lon ?? el.lon;
      if (elLat == null || elLon == null) continue;
      const name = el.tags?.name;
      if (!name) continue;

      const amenity = el.tags?.amenity || el.tags?.landuse || el.tags?.tourism || el.tags?.leisure || '';
      const isSchool = ['school', 'university', 'college'].includes(el.tags?.amenity);
      const isCemetery = el.tags?.amenity === 'grave_yard' || el.tags?.landuse === 'cemetery';
      events.push({
        lat: elLat, lng: elLon, type: 'local-event', kind: 'place',
        category: isSchool ? 'education' : isCemetery ? 'cemetery' : el.tags?.tourism ? 'attraction' : el.tags?.leisure ? 'recreation' : 'venue',
        title: name,
        venue: name,
        severity: 'low',
        timestamp: new Date().toISOString(),
        source: 'openstreetmap',
        description: amenity.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
      });
    }
  } catch { /* OSM venues unavailable */ }

  // OSM doesn't carry photos; backfill from Wikipedia when a venue has a
  // same-named article (common for museums, theatres, parks) so these places
  // aren't the only ones in the feed without an image.
  if (events.length) await backfillImagesFromWikipedia(events.slice(0, 20));

  return events;
}

// Batched exact-title lookup -- only attaches an image when Wikipedia has a
// page matching the venue name (no fuzzy search, so no risk of mismatched photos).
async function backfillImagesFromWikipedia(events) {
  const titles = events.map(e => e.title);
  try {
    const data = await fetchWithTimeout(
      `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(titles.join('|'))}` +
      `&prop=pageimages&piprop=thumbnail|original&pithumbsize=480&redirects=1&format=json`
    );
    const pages = Object.values(data?.query?.pages || {});
    const imageByTitle = new Map();
    for (const page of pages) {
      const image = page.original?.source || page.thumbnail?.source;
      if (image) imageByTitle.set(page.title, image);
    }
    // `redirects` in the response maps a queried title to the page title it resolved to.
    for (const r of (data?.query?.redirects || [])) {
      if (imageByTitle.has(r.to)) imageByTitle.set(r.from, imageByTitle.get(r.to));
    }
    for (const event of events) {
      const image = imageByTitle.get(event.title);
      if (image) event.image = image;
    }
  } catch { /* Wikipedia image backfill unavailable */ }
}

// News RSS fallback: search for local events in news
async function fetchEventNews(cityName) {
  const events = [];
  if (!cityName) return events;

  const query = encodeURIComponent(`${cityName} event OR festival OR concert OR fair OR market`);
  try {
    const rss = await fetchText(
      `https://news.google.com/rss/search?q=${query}&hl=en&gl=CA&ceid=CA:en`
    );
    const items = rss.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const item of items.slice(0, 10)) {
      const titleMatch = item.match(/<title><!\[CDATA\[(.*?)\]\]>/);
      const dateMatch = item.match(/<pubDate>(.*?)<\/pubDate>/);
      const title = titleMatch ? titleMatch[1] : null;
      if (!title) continue;

      const lower = title.toLowerCase();
      const isEvent = ['event', 'festival', 'concert', 'fair', 'market', 'parade',
        'show', 'exhibit', 'celebration', 'fundraiser', 'tournament'].some(k => lower.includes(k));
      if (!isEvent) continue;

      // Google News titles are "Headline - Publication"; split that off so the
      // publication can show as the venue/source instead of the detail panel
      // having nothing but a title (the news item carries no other metadata).
      const splitIdx = title.lastIndexOf(' - ');
      const headline = splitIdx > 0 ? title.slice(0, splitIdx) : title;
      const publication = splitIdx > 0 ? title.slice(splitIdx + 3) : null;

      events.push({
        // A news headline has no venue coordinates. Keep it in the feed for
        // context, but never invent a map location for it.
        lat: null,
        lng: null,
        type: 'local-event', kind: 'event', category: 'community',
        title: headline.length > 80 ? headline.slice(0, 77) + '...' : headline,
        venue: publication,
        severity: 'low',
        timestamp: dateMatch ? new Date(dateMatch[1]).toISOString() : new Date().toISOString(),
        source: 'news_rss',
      });
    }
  } catch { /* news unavailable */ }
  return events;
}

async function reverseGeocode(lat, lon) {
  try {
    const data = await fetchWithTimeout(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&zoom=10`,
      {}, 5000
    );
    return data.address?.city || data.address?.town || data.address?.village || data.address?.county || null;
  } catch {
    return null;
  }
}

// A slow source (Overpass allows 20s) must not hold the whole response; late sources are dropped and
// picked up by the next background refresh.
const SOURCE_CAP_MS = 6000;
const capped = (p) => Promise.race([p.catch(() => []), new Promise(r => setTimeout(() => r([]), SOURCE_CAP_MS))]);

// Places don't expire. When a source times out, keep what it said last time instead of
// overwriting a full area with a thin one for a day.
function keepMissingSources(events, previous) {
  const answered = new Set(events.map(e => e.source));
  return events.concat(previous.filter(e => e.kind === 'place' && !answered.has(e.source)));
}

async function computeEvents(lat, lon, radius, cacheKey) {
  const apiKey = process.env.PREDICTHQ_API_KEY;
  const fetchers = [];
  const attemptedSources = [];

  // PredictHQ if key available
  if (apiKey) {
    attemptedSources.push('predicthq');
    fetchers.push(capped(fetchPredictHQ(lat, lon, radius, apiKey)));
  }

  // Free fallbacks (always run)
  attemptedSources.push('eventbrite', 'wikipedia', 'openstreetmap');
  fetchers.push(capped(fetchEventbrite(lat, lon)));
  fetchers.push(capped(fetchWikipediaPlaces(lat, lon)));
  fetchers.push(capped(fetchOSMVenues(lat, lon)));

  // News fallback with city name, geocoded inside the parallel set instead of before it
  attemptedSources.push('news_rss');
  fetchers.push(capped(reverseGeocode(lat, lon).then(city => (city ? fetchEventNews(city) : []))));

  const results = await Promise.all(fetchers);
  const events = keepMissingSources(results.flat(), cache.get(cacheKey)?.data || []);

  // Deduplicate by title similarity
  const seen = new Set();
  const deduped = events.filter(e => {
    const key = e.title.toLowerCase().slice(0, 30);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const entry = { data: deduped, ts: Date.now() };
  if (deduped.length === 0) return { deduped, attemptedSources };
  cache.set(cacheKey, entry);
  try {
    const kvClient = await getKv();
    if (kvClient) await kvClient.set(`local-events:${cacheKey}`, entry, { ex: KV_TTL_SEC });
  } catch { /* cache only */ }
  return { deduped, attemptedSources };
}

export default async function handler(req, res) {
  let lat = parseFloat(req.query.lat);
  let lon = parseFloat(req.query.lon);
  const radius = req.query.radius || '50km';

  if (isNaN(lat) || isNaN(lon)) {
    return res.status(400).json({ error: 'lat and lon query params required' });
  }

  // 0.1 deg (~11km) key: both sources search a 50km radius, and per-1km keys missed on every pan
  const cacheKey = `${lat.toFixed(1)},${lon.toFixed(1)}`;
  // Search from the middle of the square, not from whoever asked first, or the far side has no places.
  [lat, lon] = cacheKey.split(',').map(Number);
  let cached = cache.get(cacheKey);
  // The in-isolate Map dies with the isolate; a cold request took 23s. KV carries it across.
  if (!cached) {
    try {
      const kvClient = await getKv();
      const hit = kvClient ? await kvClient.get(`local-events:${cacheKey}`) : null;
      if (hit) { cached = Array.isArray(hit) ? { data: hit, ts: 0 } : hit; cache.set(cacheKey, cached); }
    } catch { /* cache only */ }
  }
  const fresh = cached && (Date.now() - cached.ts) < CACHE_TTL_MS;
  if (cached && !fresh && !refreshing.has(cacheKey) && globalThis.__waitUntil) {
    // Stale: answer instantly from cache, refresh in the background (same pattern as news.js)
    refreshing.add(cacheKey);
    globalThis.__waitUntil(
      computeEvents(lat, lon, radius, cacheKey).catch(() => {}).finally(() => refreshing.delete(cacheKey))
    );
  }
  if (cached && (fresh || globalThis.__waitUntil)) {
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    return res.status(200).json({
      events: cached.data,
      cached: true,
      meta: buildMeta(fresh ? 'cache' : 'stale', { cached: true, cacheAgeMs: Date.now() - cached.ts }),
    });
  }

  const apiKey = process.env.PREDICTHQ_API_KEY;
  try {
    const { deduped, attemptedSources } = await computeEvents(lat, lon, radius, cacheKey);
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    const sources = [...new Set(deduped.map(e => e.source))];
    const degraded = deduped.length === 0;
    return res.status(200).json({
      events: deduped,
      sources,
      attemptedSources,
      meta: buildMeta(degraded ? 'degraded' : 'live', degraded
        ? { degraded: true, warning: 'No local event feeds produced results for this location' }
        : {}),
    });
  } catch (err) {
    console.error('Local events API error:', err);
    if (cached) {
      return res.status(200).json({
        events: cached.data,
        stale: true,
        meta: buildMeta('stale', {
          cached: true,
          degraded: true,
          cacheAgeMs: Date.now() - cached.ts,
          warning: 'Local event providers failed; serving stale cached data',
        }),
      });
    }
    return res.status(200).json({
      events: [],
      attemptedSources: apiKey ? ['predicthq', 'eventbrite', 'wikipedia', 'openstreetmap', 'news_rss'] : ['eventbrite', 'wikipedia', 'openstreetmap', 'news_rss'],
      meta: buildMeta('degraded', {
        degraded: true,
        warning: 'Local event providers failed and no cached data is available',
      }),
    });
  }
}
