import { applyCors } from './_cors.js';
import { aboutTicker } from './_ticker-news.js';
import { getKv } from './_kv.js';

// GDELT GDoc API — free, no auth, real-time global news
const GDELT_BASE = 'https://api.gdeltproject.org/api/v2/doc/doc';
const CACHE_TTL = 3 * 60 * 1000;
const DEDUP_THRESHOLD = 0.6;

// L2 Upstash cache for stock news. Mobile cold-loads were hitting GDELT/Google
// directly with 3 retries (~3s). A warm KV entry returns instantly without
// touching either upstream. Mirrors the L2 pattern in stocks-free.js.
const KV_FRESH_MS = 15 * 60 * 1000;  // serve instantly, no refetch
const KV_STALE_SEC = 24 * 60 * 60;   // KV entry lifetime; stale entries are served instantly while a refresh runs

// Stale-while-revalidate: GDELT routinely hangs to its 8s timeout, so a
// cache miss meant a 9-10s spinner in the app. Any stale entry is now
// returned at once and the upstream fetch runs after the response via the
// Worker's waitUntil (worker/index.js sets globalThis.__waitUntil).
// ponytail: per-isolate dedupe set, KV lock if refresh storms show up.
const refreshing = new Set();
const NOOP_RES = { setHeader() { return this; }, status() { return this; }, json() { return this; }, end() { return this; } };
function serveStaleAndRefresh(req, res, key, entry) {
  if (!refreshing.has(key) && globalThis.__waitUntil) {
    refreshing.add(key);
    globalThis.__waitUntil(
      handler({ ...req, __refresh: true }, NOOP_RES).finally(() => refreshing.delete(key)),
    );
  }
  res.setHeader('Cache-Control', 's-maxage=60');
  return res.status(200).json({
    ...entry.data,
    meta: buildMeta('stale', { cached: true, source: 'kv', cacheAgeMs: Date.now() - entry.ts }),
  });
}

async function kvReadNews(key) {
  const kv = await getKv();
  if (!kv) return null;
  const raw = await kv.get(key);
  if (!raw) return null;
  // An empty entry is a miss, never something to serve.
  try { const e = typeof raw === 'string' ? JSON.parse(raw) : raw; return e?.data?.articles?.length ? e : null; } catch { return null; }
}

async function kvWriteNews(key, entry) {
  if (!entry?.data?.articles?.length) return;
  const kv = await getKv();
  if (!kv) return;
  await kv.set(key, JSON.stringify(entry), { ex: KV_STALE_SEC });
}

// Cache keyed by "query:lat:lon", capped at 100 entries
const MAX_CACHE = 100;
const cache = new Map();

function cacheSet(key, value) {
  if (!value?.data?.articles?.length) return;
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(key, value);
}

function buildMeta(status, extra = {}) {
  return {
    status,
    updatedAt: new Date().toISOString(),
    ...extra,
  };
}

// City list for geo keyword matching and lat/lon -> city name lookup
const CITIES = [
  { name: 'New York',      lat: 40.7128,  lon: -74.0060  },
  { name: 'Los Angeles',   lat: 34.0522,  lon: -118.2437 },
  { name: 'Chicago',       lat: 41.8781,  lon: -87.6298  },
  { name: 'Boston',        lat: 42.3601,  lon: -71.0589  },
  { name: 'Miami',         lat: 25.7617,  lon: -80.1918  },
  { name: 'Dallas',        lat: 32.7767,  lon: -96.7970  },
  { name: 'San Francisco', lat: 37.7749,  lon: -122.4194 },
  { name: 'Washington DC', lat: 38.9072,  lon: -77.0369  },
  { name: 'London',        lat: 51.5074,  lon: -0.1278   },
  { name: 'Paris',         lat: 48.8566,  lon: 2.3522    },
  { name: 'Tokyo',         lat: 35.6762,  lon: 139.6503  },
  { name: 'Vancouver',     lat: 49.2827,  lon: -123.1207 },
  { name: 'Toronto',       lat: 43.6532,  lon: -79.3832  },
  { name: 'Sydney',        lat: -33.8688, lon: 151.2093  },
  { name: 'Berlin',        lat: 52.5200,  lon: 13.4050   },
  { name: 'Moscow',        lat: 55.7558,  lon: 37.6173   },
  { name: 'Beijing',       lat: 39.9042,  lon: 116.4074  },
  { name: 'Mumbai',        lat: 19.0760,  lon: 72.8777   },
  { name: 'Dubai',         lat: 25.2048,  lon: 55.2708   },
  { name: 'Sao Paulo',     lat: -23.5505, lon: -46.6333  },
  { name: 'Mexico City',   lat: 19.4326,  lon: -99.1332  },
  { name: 'Seoul',         lat: 37.5665,  lon: 126.9780  },
  { name: 'Singapore',     lat: 1.3521,   lon: 103.8198  },
  { name: 'Hong Kong',     lat: 22.3193,  lon: 114.1694  },
  { name: 'Istanbul',      lat: 41.0082,  lon: 28.9784   },
  { name: 'Cairo',         lat: 30.0444,  lon: 31.2357   },
  { name: 'Lagos',         lat: 6.5244,   lon: 3.3792    },
  { name: 'Nairobi',       lat: -1.2921,  lon: 36.8219   },
  { name: 'Buenos Aires',  lat: -34.6037, lon: -58.3816  },
  { name: 'Montreal',      lat: 45.5017,  lon: -73.5673  },
  { name: 'Pemberton',     lat: 50.3281,  lon: -122.7494 },
  { name: 'Whistler',      lat: 50.1163,  lon: -122.9574 },
  { name: 'Squamish',      lat: 49.7167,  lon: -123.1600 },
  { name: 'Langley',       lat: 49.1047,  lon: -122.6591 },
  { name: 'Chilliwack',    lat: 49.1637,  lon: -122.0705 },
  { name: 'Abbotsford',    lat: 49.0504,  lon: -122.3045 },
  { name: 'Mission',       lat: 49.0254,  lon: -122.3080 },
  { name: 'Burnaby',       lat: 49.2503,  lon: -122.9724 },
  { name: 'Richmond',      lat: 49.1664,  lon: -123.1320 },
  { name: 'Coquitlam',     lat: 49.2827,  lon: -122.7871 },
  { name: 'Maple Ridge',   lat: 49.1950,  lon: -122.5961 },
  { name: 'Delta',         lat: 49.0165,  lon: -123.0724 },
  { name: 'Brampton',      lat: 43.7315,  lon: -79.7624  },
  { name: 'Markham',       lat: 43.8509,  lon: -79.3708  },
  { name: 'Mississauga',   lat: 43.5890,  lon: -79.6441  },
  { name: 'Oakville',      lat: 43.4643,  lon: -79.6437  },
];

// Tracking params stripped from URLs for dedup
const TRACKING_PARAMS = /utm_[^&]+|fbclid|gclid|ref|source|campaign|medium|content|term/gi;

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function nearestCity(lat, lon) {
  let best = null;
  let bestDist = Infinity;
  for (const city of CITIES) {
    const d = haversineKm(lat, lon, city.lat, city.lon);
    if (d < bestDist) {
      bestDist = d;
      best = city;
    }
  }
  return best;
}

function normalizeTitle(title) {
  return (title || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .trim();
}

function titleWords(title) {
  return new Set(normalizeTitle(title).split(/\s+/).filter(Boolean));
}

function jaccardSim(setA, setB) {
  if (setA.size === 0 && setB.size === 0) return 1;
  const intersection = new Set([...setA].filter(x => setB.has(x)));
  const union = new Set([...setA, ...setB]);
  return intersection.size / union.size;
}

function normalizeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    // Strip tracking params
    const keep = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (!k.match(/^utm_|^fbclid|^gclid|^ref$|^source$|^campaign$|^medium$|^content$|^term$/i)) {
        keep.push([k, v]);
      }
    }
    u.search = keep.length ? '?' + new URLSearchParams(keep).toString() : '';
    // Strip www prefix, trailing slash
    const host = u.hostname.replace(/^www\./, '');
    const path = u.pathname.replace(/\/$/, '') || '/';
    return `${host}${path}${u.search}`;
  } catch {
    return rawUrl;
  }
}

const ENGLISH_STOPS = new Set(['the', 'is', 'are', 'was', 'has', 'for', 'and', 'but', 'not', 'this', 'that', 'with', 'from', 'will', 'been', 'have', 'its', 'says', 'said', 'new', 'after', 'how', 'why', 'what', 'who', 'could', 'would', 'should', 'about', 'into', 'over', 'more', 'than', 'also', 'being', 'their', 'which', 'on', 'at', 'by', 'to', 'in', 'of', 'as', 'an', 'or', 'no', 'up']);

function isEnglishTitle(title) {
  if (!title || title.length < 10) return false;
  const latinCount = [...title].filter(c => c.charCodeAt(0) < 128).length;
  if ((latinCount / Math.max(title.length, 1)) <= 0.6) return false;
  const words = title.toLowerCase().replace(/[^\w\s]/g, '').split(/\s+/);
  const matches = words.filter(w => ENGLISH_STOPS.has(w)).length;
  return matches >= 2;
}

export function dedup(articles) {
  const seen = [];
  const seenUrls = new Set();
  const result = [];

  for (const article of articles) {
    const normUrl = normalizeUrl(article.url);
    if (seenUrls.has(normUrl)) continue;

    const words = titleWords(article.title);
    let isDup = false;
    for (const prev of seen) {
      if (jaccardSim(words, prev.words) >= DEDUP_THRESHOLD) {
        isDup = true;
        break;
      }
    }
    if (!isDup) {
      seenUrls.add(normUrl);
      seen.push({ words });
      result.push(article);
    }
  }
  // Round-robin by source so one feed (CNBC posts the most) can't fill the top of the list.
  const bySource = new Map();
  for (const a of result) {
    const k = a.source || a.newsSource || '';
    if (!bySource.has(k)) bySource.set(k, []);
    bySource.get(k).push(a);
  }
  const queues = [...bySource.values()];
  const mixed = [];
  for (let i = 0; mixed.length < result.length; i++) for (const q of queues) if (q[i]) mixed.push(q[i]);
  return mixed;
}

function extractGeo(article) {
  // Prefer GDELT's own geocoded fields
  if (article.sourcelat && article.sourcelon) {
    const lat = parseFloat(article.sourcelat);
    const lon = parseFloat(article.sourcelon);
    if (!isNaN(lat) && !isNaN(lon)) return { lat, lon };
  }

  // Keyword match against title
  const titleLower = (article.title || '').toLowerCase();
  for (const city of CITIES) {
    if (titleLower.includes(city.name.toLowerCase())) {
      return { lat: city.lat, lon: city.lon };
    }
  }

  return { lat: null, lon: null };
}

function gdeltDateToIso(seendate) {
  // GDELT format: "20260228T120000Z" or "20260228120000"
  if (!seendate) return null;
  const s = seendate.replace('T', '').replace('Z', '');
  if (s.length < 14) return null;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}Z`;
}

async function fetchGdelt(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const r = await fetch(url, { signal: controller.signal });
    if (!r.ok) throw new Error(`GDELT ${r.status}`);
    // GDELT answers rate-limit/bad-query errors with HTTP 200 and a plaintext
    // body ("Please limit requests to one every 5 seconds", "The specified
    // phrase is too short"). Blindly calling r.json() turned those into an
    // opaque parse error, so the caller silently degraded to Google-only —
    // which is why every article arrived image-less. Surface the real reason.
    const body = await r.text();
    if (!body.trimStart().startsWith('{')) {
      throw new Error(`GDELT: ${body.trim().slice(0, 120)}`);
    }
    const json = JSON.parse(body);

    return (json.articles || []).map(a => {
      const { lat: gLat, lon: gLon } = extractGeo(a);
      let source = a.domain || '';
      try {
        source = new URL(a.url).hostname.replace(/^www\./, '');
      } catch {}
      return {
        title: a.title || '',
        url: a.url || '',
        source,
        sourceUrl: source ? `https://${source}` : null,
        image: a.socialimage || null,
        lat: gLat,
        lon: gLon,
        publishedAt: gdeltDateToIso(a.seendate),
        newsSource: 'gdelt',
      };
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGoogleNews(queryTerms, lat, lon) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const query = queryTerms.join(' ');
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
    const r = await fetch(url, { signal: controller.signal });
    if (!r.ok) throw new Error(`Google News ${r.status}`);
    const xml = await r.text();

    const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

    return items.map(item => {
      const title = (item.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i)?.[1]
        || item.match(/<title>([\s\S]*?)<\/title>/i)?.[1]
        || '')
        .trim();
      const articleUrl = (item.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '').trim();
      const sourceTag = (item.match(/<source\b[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/source>/i)?.[1]
        || item.match(/<source\b[^>]*>([\s\S]*?)<\/source>/i)?.[1]
        || '')
        .trim();
      // Google News wraps every link in an opaque news.google.com redirect, so
      // the article URL's host is useless for branding. <source url="..."> is
      // the only publisher identity in the feed.
      const sourceUrl = (item.match(/<source\b[^>]*\burl="([^"]+)"/i)?.[1] || '').trim() || null;
      const pubDate = (item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '').trim();
      const { lat: gLat, lon: gLon } = extractGeo({ title });

      let source = sourceTag;
      if (!source) {
        try {
          source = new URL(articleUrl).hostname.replace(/^www\./, '');
        } catch {
          source = '';
        }
      }

      const publishedAt = pubDate && !Number.isNaN(Date.parse(pubDate))
        ? new Date(pubDate).toISOString()
        : null;

      return {
        title,
        url: articleUrl,
        source,
        sourceUrl,
        image: null,
        lat: gLat ?? lat ?? null,
        lon: gLon ?? lon ?? null,
        publishedAt,
        newsSource: 'google',
      };
    });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// Bing News RSS. From Cloudflare's edge Google News answers 503 "Sorry" and
// GDELT 429s, which left the app on "No News". Bing serves the same IPs fine.
function decodeXml(text) {
  return (text || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .trim();
}

// Plain RSS 2.0 reader for Bing, Yahoo Finance and CNBC feeds.
async function fetchRss(url, newsSource, lat, lon) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const r = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!r.ok) throw new Error(`${newsSource} ${r.status}`);
    const xml = await r.text();
    const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
    return items.map(item => {
      const tag = (name) => decodeXml(item.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\/${name}>`, 'i'))?.[1]);
      const title = tag('title');
      // Bing links are bing.com/news/apiclick.aspx redirects; the real article is the url= param.
      let articleUrl = tag('link');
      try { articleUrl = new URL(articleUrl).searchParams.get('url') || articleUrl; } catch { /* keep raw */ }
      let source = tag('News:Source').replace(/ on MSN$/, '');
      if (!source) { try { source = new URL(articleUrl).hostname.replace(/^www\./, ''); } catch { source = ''; } }
      const image = tag('News:Image') || decodeXml(item.match(/<media:(?:content|thumbnail)\b[^>]*\burl="([^"]+)"/i)?.[1]) || null;
      const pubDate = tag('pubDate');
      const { lat: gLat, lon: gLon } = extractGeo({ title });
      return {
        title,
        url: articleUrl,
        source,
        sourceUrl: null,
        image,
        lat: gLat ?? lat ?? null,
        lon: gLon ?? lon ?? null,
        publishedAt: pubDate && !Number.isNaN(Date.parse(pubDate)) ? new Date(pubDate).toISOString() : null,
        newsSource,
      };
    }).filter(a => a.title && a.url);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// From Cloudflare's edge Google answers 503 and Bing sometimes serves a bot
// page, so Yahoo Finance (per ticker) and CNBC plus MarketWatch (no location) are the steady floor.
const CNBC_BUSINESS = 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10001147';
const MARKETWATCH_TOP = 'https://feeds.content.dowjones.io/public/rss/mw_topstories';
// More plain RSS that answers bots, so business news has more than two voices.
const MORE_BUSINESS = [
  ['https://feeds.bbci.co.uk/news/business/rss.xml', 'bbc'],
  ['https://www.cbc.ca/webfeed/rss/rss-business', 'cbc'],
  ['https://feeds.npr.org/1006/rss.xml', 'npr'],
];
async function fetchRssNews(queryTerms, lat, lon) {
  const q = queryTerms.join(' ');
  const ticker = queryTerms[1] === 'stock' && /^[A-Za-z.^=-]{1,10}$/.test(queryTerms[0]) ? queryTerms[0].toUpperCase() : null;
  const feeds = [
    fetchGoogleNews(queryTerms, lat, lon),
    fetchRss(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss`, 'bing', lat, lon),
  ];
  if (ticker) feeds.push(fetchRss(`https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(ticker)}&region=US&lang=en-US`, 'yahoo', lat, lon));
  else if (lat == null) feeds.push(fetchRss(CNBC_BUSINESS, 'cnbc', null, null), fetchRss(MARKETWATCH_TOP, 'marketwatch', null, null),
    ...MORE_BUSINESS.map(([u, src]) => fetchRss(u, src, null, null)));
  return (await Promise.all(feeds)).flat();
}

async function handleStockNews(req, res, query) {
  const norm = query.toLowerCase();
  const cacheKey = `stock:${norm}`;
  const kvKey = `news:stock:v3:${norm}`;

  // L1 in-memory
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL) {
    res.setHeader('Cache-Control', 's-maxage=300');
    return res.status(200).json({
      ...hit.data,
      meta: buildMeta('cache', { cached: true, cacheAgeMs: Date.now() - hit.ts }),
    });
  }

  // L2 Upstash — serve instantly while fresh, no upstream call
  const kvHit = await kvReadNews(kvKey);
  if (!req.__refresh && kvHit?.data && Date.now() - kvHit.ts >= KV_FRESH_MS) {
    return serveStaleAndRefresh(req, res, kvKey, kvHit);
  }
  if (kvHit && kvHit.ts && Date.now() - kvHit.ts < KV_FRESH_MS) {
    cacheSet(cacheKey, kvHit);
    res.setHeader('Cache-Control', 's-maxage=300');
    return res.status(200).json({
      ...kvHit.data,
      meta: buildMeta('cache', { cached: true, source: 'kv', cacheAgeMs: Date.now() - kvHit.ts }),
    });
  }

  // Search GDELT directly for the stock symbol/company name
  // GDELT rejects quoted phrases under 5 characters ("The specified phrase is
  // too short"), so every short ticker (AAPL, HOOD, NVDA) failed outright and
  // fell through to Google News, which carries no images at all.
  const gdeltTerm = query.length >= 5 ? `"${query}"` : query;
  const gdeltParams = new URLSearchParams({
    query: `${gdeltTerm} business`,
    mode: 'artlist',
    maxrecords: '15',
    format: 'json',
    sort: 'datedesc',
    sourcelang: 'english',
  });
  const gdeltUrl = `${GDELT_BASE}?${gdeltParams}`;

  try {
    const [gdeltResult, googleResult] = await Promise.allSettled([
      fetchGdelt(gdeltUrl),
      fetchRssNews([query, 'stock'], null, null),
    ]);

    const gdeltArticles = gdeltResult.status === 'fulfilled' ? gdeltResult.value : [];
    const googleArticles = googleResult.status === 'fulfilled' ? googleResult.value : [];
    const articles = dedup([...gdeltArticles, ...googleArticles]).filter(a => isEnglishTitle(a.title) && aboutTicker(a.title, query));

    const data = { articles, meta: buildMeta('live') };
    const entry = { ts: Date.now(), data };
    cacheSet(cacheKey, entry);
    await kvWriteNews(kvKey, entry);
    res.setHeader('Cache-Control', 's-maxage=300');
    return res.status(200).json(data);
  } catch {
    try {
      const googleArticles = await fetchRssNews([query, 'stock'], null, null);
      const articles = dedup(googleArticles).filter(a => isEnglishTitle(a.title) && aboutTicker(a.title, query));
      if (articles.length > 0) {
        const data = { articles, meta: buildMeta('live', { degraded: true }) };
        const entry = { ts: Date.now(), data };
        cacheSet(cacheKey, entry);
        await kvWriteNews(kvKey, entry);
        res.setHeader('Cache-Control', 's-maxage=300');
        return res.status(200).json(data);
      }
    } catch { /* Google News also failed */ }

    // Both upstreams failed — serve stale KV instead of an empty list
    if (kvHit && kvHit.data) {
      cacheSet(cacheKey, kvHit);
      res.setHeader('Cache-Control', 's-maxage=60');
      return res.status(200).json({
        ...kvHit.data,
        meta: buildMeta('stale', { cached: true, source: 'kv', cacheAgeMs: Date.now() - kvHit.ts }),
      });
    }

    return res.status(200).json({ articles: [], meta: buildMeta('empty') });
  }
}

export default async function handler(req, res) {
  applyCors(req, res);

  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const { category = 'business', lat, lon, q } = req.query;

  // Stock-specific news query (e.g., ?q=HOOD or ?q=Robinhood)
  if (q && q.trim()) {
    return handleStockNews(req, res, q.trim());
  }

  // Build cache key
  const near = lat && lon ? nearestCity(parseFloat(lat), parseFloat(lon)) : null;
  const cacheKey = near ? `${category}:city:${near.name}` : `${category}::`; // general key unchanged, its cache stays warm
  const kvKey = `news:geo:v3:${cacheKey}`;

  // L1 in-memory
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL) {
    res.setHeader('Cache-Control', 's-maxage=300');
    return res.status(200).json({
      ...hit.data,
      meta: buildMeta('cache', { cached: true, cacheAgeMs: Date.now() - hit.ts }),
    });
  }

  // L2 Upstash — survives cold starts, serves instantly while fresh.
  // The geo/general path previously had no KV layer, so every cold lambda
  // hit GDELT + Google directly (~3s). This mirrors the stock path.
  const kvHit = await kvReadNews(kvKey);
  if (!req.__refresh && kvHit?.data && Date.now() - kvHit.ts >= KV_FRESH_MS) {
    return serveStaleAndRefresh(req, res, kvKey, kvHit);
  }
  if (kvHit && kvHit.ts && Date.now() - kvHit.ts < KV_FRESH_MS) {
    cacheSet(cacheKey, kvHit);
    res.setHeader('Cache-Control', 's-maxage=300');
    return res.status(200).json({
      ...kvHit.data,
      meta: buildMeta('cache', { cached: true, source: 'kv', cacheAgeMs: Date.now() - kvHit.ts }),
    });
  }

  // Build GDELT query string
  let queryTerms = [category];
  let parsedLat = null;
  let parsedLon = null;

  if (lat && lon) {
    parsedLat = parseFloat(lat);
    parsedLon = parseFloat(lon);
    if (!isNaN(parsedLat) && !isNaN(parsedLon)) {
      const city = nearestCity(parsedLat, parsedLon);
      if (city) queryTerms.push(`"${city.name}"`);
    } else {
      parsedLat = null;
      parsedLon = null;
    }
  }

  const queryStr = queryTerms.join(' ');
  const params = new URLSearchParams({
    query: queryStr,
    mode: 'artlist',
    maxrecords: '30',
    format: 'json',
    sort: 'datedesc',
    sourcelang: 'english',
  });
  const url = `${GDELT_BASE}?${params}`;
  // ponytail: fetch Google once, up front, in parallel with GDELT. Retrying
  // it again inside the catch (old code) double-paid its 8s timeout on top
  // of GDELT's, pushing total latency past the client's 15s timeout — the
  // "loads forever then errors" report. Never re-fetch what already ran.
  const [gdeltResult, googleResult] = await Promise.allSettled([
    fetchGdelt(url),
    fetchRssNews(queryTerms, parsedLat, parsedLon),
  ]);
  let googleArticles = googleResult.status === 'fulfilled' ? googleResult.value : [];

  try {
    if (gdeltResult.status === 'rejected') {
      throw gdeltResult.reason;
    }

    const gdeltArticles = gdeltResult.value;
    const articles = dedup([...gdeltArticles, ...googleArticles]).filter(a => isEnglishTitle(a.title));
    const data = {
      articles,
      meta: buildMeta('live'),
    };
    const entry = { ts: Date.now(), data };
    cacheSet(cacheKey, entry);
    await kvWriteNews(kvKey, entry);
    res.setHeader('Cache-Control', 's-maxage=300');
    return res.status(200).json(data);
  } catch (err) {
    console.warn('GDELT news error:', err.message);

    googleArticles = dedup(googleArticles).filter(a => isEnglishTitle(a.title));

    if (googleArticles.length > 0) {
      const data = {
        articles: googleArticles,
        meta: buildMeta('live', {
          degraded: true,
          warning: 'GDELT unavailable; serving Google News results',
        }),
      };
      const entry = { ts: Date.now(), data };
      cacheSet(cacheKey, entry);
      await kvWriteNews(kvKey, entry);
      res.setHeader('Cache-Control', 's-maxage=300');
      return res.status(200).json(data);
    }

    // Return stale cache on failure instead of empty array (L1, then L2 KV)
    const stale = cache.get(cacheKey);
    if (stale) {
      res.setHeader('Cache-Control', 's-maxage=60');
      return res.status(200).json({
        ...stale.data,
        meta: buildMeta('stale', {
          cached: true,
          degraded: true,
          cacheAgeMs: Date.now() - stale.ts,
          warning: 'GDELT unavailable; serving stale cached news',
        }),
      });
    }
    if (kvHit && kvHit.data) {
      cacheSet(cacheKey, kvHit);
      res.setHeader('Cache-Control', 's-maxage=60');
      return res.status(200).json({
        ...kvHit.data,
        meta: buildMeta('stale', {
          cached: true,
          source: 'kv',
          degraded: true,
          cacheAgeMs: Date.now() - kvHit.ts,
          warning: 'GDELT unavailable; serving stale cached news',
        }),
      });
    }

    // A city with no fresh news still gets headlines: fall back to the general feed's cache.
    const general = near ? await kvReadNews(`news:geo:v3:${category}::`) : null;
    if (general?.data) {
      res.setHeader('Cache-Control', 's-maxage=60');
      return res.status(200).json({
        ...general.data,
        meta: buildMeta('stale', { cached: true, source: 'kv', degraded: true, cacheAgeMs: Date.now() - general.ts,
          warning: 'No local news right now; serving general headlines' }),
      });
    }

    return res.status(502).json({
      error: 'GDELT unavailable',
      articles: [],
      meta: buildMeta('degraded', {
        degraded: true,
        warning: 'GDELT unavailable and no cached news is available',
      }),
    });
  }
}
