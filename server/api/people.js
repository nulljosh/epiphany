import { applyCors } from './_cors.js';
import { getSessionUser, errorResponse } from './auth-helpers.js';
import { isPro } from './gates.js';
import { UA } from './_ua.js';

const CACHE_TTL = 10 * 60 * 1000;
const GOOGLE_TIMEOUT = 5000;
const FALLBACK_TIMEOUT = 3000;
const cache = new Map();

const SOCIAL_PLATFORMS = {
  'linkedin.com': { platform: 'linkedin', icon: 'link' },
  'twitter.com': { platform: 'twitter', icon: 'at' },
  'x.com': { platform: 'twitter', icon: 'at' },
  'github.com': { platform: 'github', icon: 'chevron.left.forwardslash.chevron.right' },
  'facebook.com': { platform: 'facebook', icon: 'person.2' },
  'instagram.com': { platform: 'instagram', icon: 'camera' },
  'youtube.com': { platform: 'youtube', icon: 'play.rectangle' },
  'reddit.com': { platform: 'reddit', icon: 'bubble.left' },
  'medium.com': { platform: 'medium', icon: 'doc.text' },
  'tiktok.com': { platform: 'tiktok', icon: 'music.note' },
};

function extractUsername(url, platform) {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (platform === 'linkedin' && parts[0] === 'in' && parts[1]) return parts[1];
    if (parts[0] && !['search', 'explore', 'settings', 'about'].includes(parts[0])) return parts[0].replace('@', '');
  } catch {}
  return null;
}

function detectSocialLinks(results) {
  const seen = new Set();
  const links = [];

  for (const link of results.flatMap((r) => [r.link, ...(r.profiles || [])])) {
    try {
      const hostname = new URL(link).hostname.replace('www.', '');
      const match = SOCIAL_PLATFORMS[hostname];
      if (match && !seen.has(match.platform)) {
        seen.add(match.platform);
        links.push({
          platform: match.platform,
          url: link,
          username: extractUsername(link, match.platform),
          icon: match.icon,
        });
      }
    } catch {}
  }

  return links;
}

function findPrimaryImage(results) {
  for (const r of results) {
    if (r.pagemap?.cse_image?.[0]?.src) return r.pagemap.cse_image[0].src;
    if (r.pagemap?.cse_thumbnail?.[0]?.src) return r.pagemap.cse_thumbnail[0].src;
  }
  return null;
}

function structureResults(query, rawItems) {
  const results = (rawItems || []).map((item) => ({
    title: item.title || '',
    snippet: item.snippet || '',
    url: item.link || '',
    displayUrl: item.displayLink || '',
    imageUrl: item.pagemap?.cse_image?.[0]?.src || item.pagemap?.cse_thumbnail?.[0]?.src || null,
  }));

  return {
    query,
    results,
    socialLinks: detectSocialLinks(rawItems || []),
    primaryImage: findPrimaryImage(rawItems || []),
    resultCount: results.length,
  };
}

async function braveSearch(query) {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  const params = new URLSearchParams({ q: query, count: '10' });

  try {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?${params}`, {
      headers: { 'Accept': 'application/json', 'X-Subscription-Token': key },
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT),
    });
    if (!res.ok) {
      console.warn(`[people] Brave Search error: ${res.status}`);
      return wikiSearch(query);
    }
    const data = await res.json();
    // map Brave's web results onto the shape structureResults() reads from Google CSE
    const items = (data.web?.results || []).map((r) => ({
      title: r.title || '',
      snippet: (r.description || '').replace(/<[^>]+>/g, ''),
      link: r.url || '',
      displayLink: r.meta_url?.hostname || '',
      pagemap: r.thumbnail?.src ? { cse_image: [{ src: r.thumbnail.src }] } : {},
    }));
    return items.length ? items : wikiSearch(query);
  } catch (err) {
    console.warn(`[people] Brave Search failed: ${err.message}`);
    return wikiSearch(query);
  }
}

async function googleSearch(query) {
  // Brave Search is preferred when its key is set; Google CSE is kept for existing setups
  if (process.env.BRAVE_SEARCH_API_KEY) return braveSearch(query);

  const key = process.env.GOOGLE_CSE_KEY;
  const cx = process.env.GOOGLE_CSE_ID;

  if (!key || !cx) {
    return wikiSearch(query);
  }

  const params = new URLSearchParams({
    key,
    cx,
    q: query,
    num: '10',
  });

  try {
    const res = await fetch(`https://www.googleapis.com/customsearch/v1?${params}`, {
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT),
    });
    if (!res.ok) {
      console.warn(`[people] Google CSE error: ${res.status}`);
      return duckDuckGoSearch(query);
    }
    const data = await res.json();
    // CSE can answer 200 with no items (whole-web search is retired); fall through so People still returns something
    return data.items?.length ? data.items : duckDuckGoSearch(query);
  } catch (err) {
    console.warn(`[people] Google CSE failed: ${err.message}`);
    return duckDuckGoSearch(query);
  }
}

async function duckDuckGoSearch(query) {
  try {
    const params = new URLSearchParams({ q: query, format: 'json', no_redirect: '1' });
    const res = await fetch(`https://api.duckduckgo.com/?${params}`, {
      signal: AbortSignal.timeout(FALLBACK_TIMEOUT),
    });
    if (!res.ok) return wikiSearch(query);
    const data = await res.json();

    const results = [];

    // Only use DDG if it has a real abstract with a real URL
    if (data.Abstract && data.AbstractURL) {
      results.push({
        title: data.Heading || query,
        snippet: data.Abstract,
        link: data.AbstractURL,
        displayLink: data.AbstractSource || '',
        pagemap: data.Image ? { cse_image: [{ src: data.Image.startsWith('http') ? data.Image : `https://duckduckgo.com${data.Image}` }] } : {},
      });
    }

    // RelatedTopics have duckduckgo.com internal URLs -- skip them,
    // fall through to Wikipedia which has real content
    if (results.length === 0) return wikiSearch(query);
    return results;
  } catch (err) {
    console.warn('[people] DuckDuckGo fallback failed:', err.message);
    return wikiSearch(query);
  }
}

// Accounts Wikidata records for a person: property id, then how its value becomes a profile link
const WIKIDATA_PROFILES = {
  P2002: (v) => `https://x.com/${v}`,
  P6634: (v) => `https://www.linkedin.com/in/${v}`,
  P2037: (v) => `https://github.com/${v}`,
  P2013: (v) => `https://www.facebook.com/${v}`,
  P2003: (v) => `https://www.instagram.com/${v}`,
  P11245: (v) => `https://www.youtube.com/@${v}`,
  P7085: (v) => `https://www.tiktok.com/@${v}`,
};

const wikiLink = (title) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
const nameWords = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// The current value of a Wikidata property, leaving out withdrawn ones and accounts with an end date (P582)
function claimValue(claims, property) {
  const live = (claims[property] || []).filter((c) => c.rank !== 'deprecated' && !c.qualifiers?.P582);
  const value = (live.find((c) => c.rank === 'preferred') || live[0])?.mainsnak?.datavalue?.value;
  return typeof value === 'string' ? value : null;
}

// Real people whose name matches the search, from Wikidata. It needs no key.
async function wikidataPeople(query) {
  try {
    const signal = AbortSignal.timeout(GOOGLE_TIMEOUT);
    const ask = async (params) => {
      const res = await fetch(`https://www.wikidata.org/w/api.php?${new URLSearchParams({ ...params, format: 'json' })}`, {
        headers: { 'User-Agent': UA },
        signal,
      });
      return res.ok ? res.json() : {};
    };

    // P31=Q5 is "instance of: human", so companies, places and films stay out
    const found = await ask({ action: 'query', list: 'search', srsearch: `${query} haswbstatement:P31=Q5`, srlimit: '5' });
    const ids = (found.query?.search || []).map((s) => s.title);
    if (!ids.length) return [];

    const { entities = {} } = await ask({
      action: 'wbgetentities',
      ids: ids.join('|'),
      props: 'labels|aliases|descriptions|sitelinks',
      languages: 'en',
      languagefallback: '1',
      sitefilter: 'enwiki',
    });
    // The search also reads descriptions, so keep only people who go by every word typed
    const words = nameWords(query);
    const people = ids.map((id) => entities[id]).filter((e) => {
      const names = [e?.labels?.en, ...(e?.aliases?.en || [])].filter(Boolean).map((n) => nameWords(n.value));
      return e?.labels?.en && words.length > 0 && names.some((name) => words.every((w) => name.includes(w)));
    });
    if (!people.length) return [];

    // Photo and accounts for the first match only, the one the profile card shows
    const { claims = {} } = await ask({ action: 'wbgetclaims', entity: people[0].id, props: '' }).catch(() => ({}));
    const photo = claimValue(claims, 'P18');
    const profiles = Object.entries(WIKIDATA_PROFILES).flatMap(([property, link]) => {
      const value = claimValue(claims, property);
      return value ? [link(encodeURIComponent(value))] : [];
    });

    return people.map((e, i) => {
      const article = e.sitelinks?.enwiki?.title;
      return {
        title: e.labels.en.value,
        snippet: e.descriptions?.en?.value || '',
        link: article ? wikiLink(article) : `https://www.wikidata.org/wiki/${e.id}`,
        displayLink: article ? 'en.wikipedia.org' : 'www.wikidata.org',
        pagemap: i === 0 && photo
          ? { cse_image: [{ src: `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(photo)}?width=200` }] }
          : {},
        profiles: i === 0 ? profiles : [],
      };
    });
  } catch (err) {
    console.warn('[people] Wikidata search failed:', err.message);
    return [];
  }
}

// What People can find with no search key: matching people first, then Wikipedia articles
async function wikiSearch(query) {
  const [articles, people] = await Promise.all([wikiArticles(query), wikidataPeople(query)]);
  if (!people.length) return articles;
  const links = new Set(people.map((p) => p.link));
  // An article's photo may show someone else, so it must not become the photo of the person found
  return [...people, ...articles.filter((a) => !links.has(a.link)).map((a) => ({ ...a, pagemap: {} }))].slice(0, 10);
}

async function wikiArticles(query) {
  try {
    const params = new URLSearchParams({
      action: 'query',
      list: 'search',
      srsearch: query,
      format: 'json',
      utf8: '1',
      srlimit: '10',
    });
    const res = await fetch(`https://en.wikipedia.org/w/api.php?${params}`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(FALLBACK_TIMEOUT),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const search = data.query?.search || [];

    // Also fetch image for the first result
    let image = null;
    if (search.length > 0) {
      try {
        const imgParams = new URLSearchParams({
          action: 'query',
          titles: search[0].title,
          prop: 'pageimages',
          format: 'json',
          pithumbsize: '200',
        });
        const imgRes = await fetch(`https://en.wikipedia.org/w/api.php?${imgParams}`, { headers: { 'User-Agent': UA } });
        const imgData = await imgRes.json();
        const pages = imgData.query?.pages || {};
        const firstPage = Object.values(pages)[0];
        image = firstPage?.thumbnail?.source || null;
      } catch {}
    }

    return search.map((item, i) => ({
      title: item.title,
      snippet: item.snippet.replace(/<[^>]+>/g, ''),
      link: wikiLink(item.title),
      displayLink: 'en.wikipedia.org',
      pagemap: i === 0 && image ? { cse_image: [{ src: image }] } : {},
    }));
  } catch (err) {
    console.warn('[people] Wikipedia fallback failed:', err.message);
    return [];
  }
}

export default async function handler(req, res) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const session = await getSessionUser(req);
  if (!(await isPro(session, req))) return errorResponse(res, 402, 'Premium required');

  const q = (req.query.q || '').trim();
  if (!q) {
    return res.status(400).json({ error: 'Missing q parameter' });
  }

  const cacheKey = q.toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    return res.json(cached.data);
  }

  try {
    const rawResults = await googleSearch(q);
    const profile = structureResults(q, rawResults);

    // nothing found may only mean every source failed, so let the next search try again
    if (profile.resultCount) cache.set(cacheKey, { data: profile, time: Date.now() });

    // Evict old entries
    if (cache.size > 200) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].time - b[1].time);
      for (let i = 0; i < 50; i++) cache.delete(oldest[i][0]);
    }

    return res.json(profile);
  } catch (err) {
    console.error('[people] Search error:', err);
    const isTimeout = err.name === 'TimeoutError' || err.name === 'AbortError';
    return res.status(isTimeout ? 504 : 500).json({
      error: isTimeout ? 'Search timed out. Try again.' : 'Search failed',
    });
  }
}
