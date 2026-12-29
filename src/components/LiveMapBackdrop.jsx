import { memo,useCallback, useEffect, useRef, useState } from 'react';
import Supercluster from 'supercluster';
import { routeHTML } from '../utils/flightRoute';
import { currentFix, retarget, step } from '../utils/flightMotion';
import { SYSTEM_FONT } from '../utils/formatting';
import { inWindow } from '../utils/mapWindow';
import { eventReach } from '../utils/mapFit';
import { BIG_CITIES } from '../utils/cities';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { alertHere } from '../utils/alertHere';

// Brookswood/Langley, BC -- home base. Used while geolocation resolves and
// as the fallback if IP geolocation fails or returns junk.
const DEFAULT_CENTER = { lat: 49.05, lon: -122.66 };
// ipapi.co's generic/default response for unresolved IPs lands on NYC --
// treat coords near there as invalid rather than persisting/centering on them.
const IP_GEO_JUNK = { lat: 40.7128, lon: -74.0060 };
// v2: only real GPS fixes are persisted. v1 entries could hold IP-geolocation
// guesses (e.g. ISP resolving to Aldergrove) that the locate button then
// treated as "current location" — bumping the key evicts those caches.
const LAST_GEO_KEY = 'epiphany_last_geo_v2';
const FRESH_GEO_MS = 30 * 60 * 1000;
const GEO_DETAIL_ZOOM = 13.6;
const PLACE_EMOJI = { 'Food & drink': '🍽️', Coffee: '☕', Grocery: '🛒', Shopping: '🛍️', 'Gas station': '⛽', Park: '🌳', Recreation: '🌳', Education: '🎓', Health: '⚕️', Attraction: '⭐', Cemetery: '🪦' };
const CACHE_DETAIL_ZOOM = 13.2;
const IP_FALLBACK_ZOOM = 11.5;
const API_BASE = import.meta.env.VITE_API_BASE_URL || '';
// Search terms for the map's category chips, matched against `${place.title} ${place.category}`
// (see /api/places' category buckets: Food & drink, Shopping, Recreation, ...).
// Emoji pins at Joshua's ask (2026-10-29): the glyph says what it is, no legend needed.
const EMOJI_CSS = 'width:24px;height:24px;font-size:18px;line-height:24px;text-align:center;cursor:pointer;filter:drop-shadow(0 1px 1px rgba(0,0,0,.45));';
const WINDOW_CHOICES = [[1, 'Last hour'], [6, 'Last 6 hours'], [24, 'Last 24 hours'], [0, 'Any time']];
// Per-kind flight switches live in mapLayers (set in Settings); `kind` comes from /api/flights.
const flightKey = (kind) => `flights_${kind || 'private'}`;
const ALERT_FILL = { red: '#ef4444', orange: '#f97316', yellow: '#eab308' };
const CATEGORY_EMOJI = { Restaurants: '🍽️', Coffee: '☕', Gas: '⛽', Parks: '🌳', Shopping: '🛍️', Groceries: '🛒' };
const CATEGORY_TERMS = { Restaurants: 'food & drink', Coffee: 'coffee', Gas: 'gas', Parks: 'park', Shopping: 'shopping', Groceries: 'grocery' };

const apiPath = (path) => `${API_BASE}${path}`;

function loadStoredGeo() {
  try {
    const raw = localStorage.getItem(LAST_GEO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.lat !== 'number' || typeof parsed?.lon !== 'number') return null;
    if (parsed?.source !== 'gps') return null;
    const age = typeof parsed?.ts === 'number' ? Date.now() - parsed.ts : Number.POSITIVE_INFINITY;
    if (age > FRESH_GEO_MS) return null;
    return { lat: parsed.lat, lon: parsed.lon, label: parsed.label || 'Last known location' };
  } catch {
    return null;
  }
}

const GEO_KEYWORDS = [
  { re: /\bnew york|nyc|knicks|nets|yankees|mets|giants|jets|rangers\b/i, lat: 40.7128, lon: -74.0060, label: 'New York' },
  { re: /\blos angeles|lakers|clippers|dodgers|rams|chargers\b/i, lat: 34.0522, lon: -118.2437, label: 'Los Angeles' },
  { re: /\bchicago|bulls|bears|cubs|white sox\b/i, lat: 41.8781, lon: -87.6298, label: 'Chicago' },
  { re: /\bboston|celtics|red sox|patriots|bruins\b/i, lat: 42.3601, lon: -71.0589, label: 'Boston' },
  { re: /\bmiami|heat|dolphins|marlins\b/i, lat: 25.7617, lon: -80.1918, label: 'Miami' },
  { re: /\bdallas|mavericks|cowboys|rangers\b/i, lat: 32.7767, lon: -96.7970, label: 'Dallas' },
  { re: /\bsan francisco|warriors|49ers|giants\b/i, lat: 37.7749, lon: -122.4194, label: 'San Francisco' },
  { re: /\bwashington|white house|senate|congress|supreme court|president\b/i, lat: 38.9072, lon: -77.0369, label: 'Washington, DC' },
  { re: /\blondon\b/i, lat: 51.5074, lon: -0.1278, label: 'London' },
  { re: /\bparis\b/i, lat: 48.8566, lon: 2.3522, label: 'Paris' },
  { re: /\btokyo\b/i, lat: 35.6762, lon: 139.6503, label: 'Tokyo' },
  { re: /\bvancouver\b/i, lat: 49.2827, lon: -123.1207, label: 'Vancouver' },
  { re: /\btoronto\b/i, lat: 43.6532, lon: -79.3832, label: 'Toronto' },
  { re: /\bhouston|texans|rockets|astros\b/i, lat: 29.7604, lon: -95.3698, label: 'Houston' },
  { re: /\bphiladelphia|eagles|76ers|sixers|phillies\b/i, lat: 39.9526, lon: -75.1652, label: 'Philadelphia' },
  { re: /\bphoenix|suns|cardinals\b/i, lat: 33.4484, lon: -112.0740, label: 'Phoenix' },
  { re: /\bseattle|seahawks|mariners|kraken\b/i, lat: 47.6062, lon: -122.3321, label: 'Seattle' },
  { re: /\bdenver|nuggets|broncos|avalanche\b/i, lat: 39.7392, lon: -104.9903, label: 'Denver' },
  { re: /\batlanta|hawks|falcons|braves\b/i, lat: 33.7490, lon: -84.3880, label: 'Atlanta' },
  { re: /\bdetroit|lions|tigers|pistons|red wings\b/i, lat: 42.3314, lon: -83.0458, label: 'Detroit' },
  { re: /\bminneapolis|minnesota|timberwolves|vikings|twins\b/i, lat: 44.9778, lon: -93.2650, label: 'Minneapolis' },
  { re: /\bmontreal|canadiens|habs\b/i, lat: 45.5017, lon: -73.5673, label: 'Montreal' },
  { re: /\bberlin\b/i, lat: 52.5200, lon: 13.4050, label: 'Berlin' },
  { re: /\bmoscow|kremlin|russia\b/i, lat: 55.7558, lon: 37.6176, label: 'Moscow' },
  { re: /\bbeijing|china\b/i, lat: 39.9042, lon: 116.4074, label: 'Beijing' },
  { re: /\bmumbai|bombay|india\b/i, lat: 19.0760, lon: 72.8777, label: 'Mumbai' },
  { re: /\bdubai|uae|emirates\b/i, lat: 25.2048, lon: 55.2708, label: 'Dubai' },
  { re: /\bsydney|australia\b/i, lat: -33.8688, lon: 151.2093, label: 'Sydney' },
  { re: /\bseoul|south korea\b/i, lat: 37.5665, lon: 126.9780, label: 'Seoul' },
  { re: /\bsingapore\b/i, lat: 1.3521, lon: 103.8198, label: 'Singapore' },
  { re: /\bistanbul|turkey\b/i, lat: 41.0082, lon: 28.9784, label: 'Istanbul' },
  { re: /\bcairo|egypt\b/i, lat: 30.0444, lon: 31.2357, label: 'Cairo' },
  { re: /\blagos|nigeria\b/i, lat: 6.5244, lon: 3.3792, label: 'Lagos' },
];

const CITY_HUBS = [
  { label: 'Vancouver', lat: 49.2827, lon: -123.1207 },
  { label: 'Toronto', lat: 43.6532, lon: -79.3832 },
  { label: 'New York', lat: 40.7128, lon: -74.0060 },
  { label: 'Chicago', lat: 41.8781, lon: -87.6298 },
  { label: 'Los Angeles', lat: 34.0522, lon: -118.2437 },
  { label: 'London', lat: 51.5074, lon: -0.1278 },
  { label: 'Paris', lat: 48.8566, lon: 2.3522 },
  { label: 'Tokyo', lat: 35.6762, lon: 139.6503 },
  { label: 'Sydney', lat: -33.8688, lon: 151.2093 },
];

function geoKeywordMatch(text) {
  for (const k of GEO_KEYWORDS) {
    if (k.re.test(text || '')) return { lat: k.lat, lon: k.lon, label: k.label };
  }
  return null;
}

function emptyPayload() {
  return {
    incidents: [], trafficIncidents: [], earthquakes: [], events: [],
    markets: [], flights: [], storms: [],
  };
}

function trafficColor(incident) {
  const text = `${incident?.type || ''} ${incident?.description || ''}`.toLowerCase();
  if (text.includes('heavy') || text.includes('accident') || text.includes('closure')) return '#ef4444';
  if (text.includes('moderate') || text.includes('slow') || text.includes('delay')) return '#f59e0b';
  return '#22c55e';
}

function mapsLink(lat, lon, zoom = 15) {
  return `https://www.google.com/maps/@${lat},${lon},${zoom}z`;
}

// '42 min ago' for event pins; null when the time is unknown.
function ago(ts) {
  const t = typeof ts === 'number' ? ts : Date.parse(ts);
  if (!Number.isFinite(t)) return null;
  const min = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}
const OLD_MS = 24 * 60 * 60 * 1000;

function markerCss({ size = 10, color, pulse, shape = 'circle', extra = '' }) {
  const radius = shape === 'circle' ? '50%' : shape === 'bar' ? '999px' : '2px';
  const shadow = pulse ? `animation:${pulse};` : '';
  return `width:${size}px;height:${size}px;border-radius:${radius};background:${color};${shadow}${extra}`;
}

// Equirectangular distance in km; plenty at city scale.
export function km(a, b) {
  const k = Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((b.lon - a.lon) * 111.32 * k, (b.lat - a.lat) * 110.57);
}

// Events within a kilometre of a saved place.
function nearbyCount(place, items, radiusKm = 1) {
  return items.filter((it) => {
    const c = extractCoords(it);
    return c ? km(place, c) <= radiusKm : false;
  }).length;
}

function extractCoords(item) {
  const lat = item.lat ?? item.latitude ?? null;
  const lon = item.lng ?? item.lon ?? item.longitude ?? null;
  return (lat != null && lon != null) ? { lat, lon } : null;
}

// Groups nearby points into count badges so dense layers (POIs, crime, etc.)
// don't render as an unreadable pile of overlapping pins. Points too far
// apart to cluster at the given zoom pass through unchanged.
function clusterPoints(items, zoom, coordsFn, radiusPx = 60) {
  const raw = [];
  const points = items.reduce((acc, item) => {
    const c = coordsFn(item);
    if (!c) return acc;
    acc.push({ type: 'Feature', properties: { idx: raw.length }, geometry: { type: 'Point', coordinates: [c.lon, c.lat] } });
    raw.push(item);
    return acc;
  }, []);
  if (points.length === 0) return [];
  const index = new Supercluster({ radius: radiusPx, maxZoom: 16 }).load(points);
  const z = Math.round(Math.min(Math.max(zoom, 0), 16));
  return index.getClusters([-180, -85, 180, 85], z).map((c) => {
    if (c.properties.cluster) {
      return {
        cluster: true,
        count: c.properties.point_count,
        lon: c.geometry.coordinates[0],
        lat: c.geometry.coordinates[1],
        clusterId: c.properties.cluster_id,
        index,
      };
    }
    return { cluster: false, item: raw[c.properties.idx], lon: c.geometry.coordinates[0], lat: c.geometry.coordinates[1] };
  });
}

function addClusterMarker(maplibregl, map, markersArray, lon, lat, count, color) {
  const el = document.createElement('div');
  const size = Math.min(50, 22 + Math.sqrt(count) * 6);
  el.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${color}dd;border:2px solid rgba(255,255,255,0.85);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:${size > 34 ? 13 : 11}px;font-family:${SYSTEM_FONT};cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,0.35);`;
  el.textContent = count > 99 ? '99+' : String(count);
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    map.easeTo({ center: [lon, lat], zoom: Math.min(map.getZoom() + 2.5, 18), duration: 300 });
  });
  markersArray.push(new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(map));
}

export function buildPopupHTML(data) {
  const esc = (s) => (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // The --map- colours are set on the map's container, so an open pop-up follows light and dark.
  return `<div>
    ${data.image ? `<img src="${esc(data.image)}" alt="" style="width:100%;height:120px;object-fit:cover;border-radius:8px;margin-bottom:8px" />` : ''}
    <div style="font-weight:700;font-size:15px;line-height:20px;padding-right:20px">${esc(data.title)}</div>
    <div style="margin-top:4px;color:var(--map-sub)">${esc(data.detail)}</div>
    <div style="margin-top:8px;font-size:11px;color:var(--map-sub);text-transform:uppercase;letter-spacing:0.06em">${esc(data.level)}</div>
    <div style="margin-top:4px;font-size:11px;color:var(--map-sub)">Source: ${esc(data.source || 'Unknown')}</div>
    ${data.link ? `<a href="${esc(data.link)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:8px;color:var(--map-link);text-decoration:underline">${esc(data.linkLabel || 'Open source')} &#8594;</a>` : ''}
  </div>`;
}

function venueExtrasHTML(details) {
  const esc = (s) => (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const photos = (details.photos || []).slice(0, 5).map((url) =>
    `<img src="${esc(url)}" alt="" style="width:80px;height:60px;object-fit:cover;border-radius:6px;flex-shrink:0" />`
  ).join('');
  const rating = details.rating != null
    ? `<div style="margin-top:6px;font-size:11px">★ ${details.rating.toFixed(1)} <span style="color:var(--map-sub)">(${details.reviewCount || 0} reviews)</span></div>`
    : '';
  const openStatus = details.isOpenNow != null
    ? `<div style="margin-top:4px;font-size:11px;font-weight:600;color:var(${details.isOpenNow ? '--map-open' : '--map-closed'})">${details.isOpenNow ? 'Open now' : 'Closed'}</div>`
    : '';
  const reviews = (details.reviews || []).map((r) =>
    `<div style="margin-top:6px;font-size:11px;color:var(--map-sub)"><b>${esc(r.user)}</b> ${'★'.repeat(r.rating)}<br/>${esc(r.text)}</div>`
  ).join('');
  return `<div style="margin-top:8px">
    ${photos ? `<div style="display:flex;gap:6px;overflow-x:auto">${photos}</div>` : ''}
    ${rating}${openStatus}${reviews}
    ${details.yelpUrl ? `<a href="${esc(details.yelpUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:6px;color:var(--map-link);text-decoration:underline">Reviews on Yelp &#8594;</a>` : ''}
  </div>`;
}

function createMarker(maplibregl, map, markersArray, css, title, data, lon, lat, layerType, activePopupRef, content = '') {
  if (lon == null || lat == null || isNaN(lon) || isNaN(lat)) return;
  const el = document.createElement('div');
  el.style.cssText = css;
  if (content) el.textContent = content;
  if (title) el.title = title;
  if (layerType) el._layerType = layerType;
  const showPopup = () => {
    if (activePopupRef?.current) activePopupRef.current.remove();
    const popup = new maplibregl.Popup({ offset: 14, closeButton: true, maxWidth: '320px', className: 'epiphany-map-popup' })
      .setLngLat([lon, lat])
      .setHTML(buildPopupHTML(data))
      .addTo(map);
    activePopupRef.current = popup;
    if (data.level === 'place' && data.title) {
      fetch(`/api/venue-details?name=${encodeURIComponent(data.title)}&lat=${lat}&lon=${lon}`)
        .then((res) => res.json())
        .then((details) => {
          if (details.available && activePopupRef?.current === popup) {
            popup.setHTML(buildPopupHTML(data) + venueExtrasHTML(details));
          }
        })
        .catch(() => {});
    }
  };
  el.addEventListener('click', (e) => { e.stopPropagation(); showPopup(); });
  markersArray.push(
    new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(map)
  );
}

function LiveMapBackdrop({ dark, mapLayers, onMapReady, autoGeo = true, chrome = true }) {
  const storedGeoRef = useRef(loadStoredGeo());
  const storedGeo = storedGeoRef.current;
  const initPos = useRef(storedGeo || DEFAULT_CENTER).current;
  const initZoom = useRef(storedGeo ? CACHE_DETAIL_ZOOM : 10.6).current;

  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markersRef = useRef([]);
  const selectedPlaceMarkerRef = useRef(null);
  const centerRef = useRef(initPos);
  const sawGeoGrantedRef = useRef(false);
  const pendingFlyRef = useRef(null);
  // The first GPS fix, held until the map has zoomed to fit the events around it. undefined = no fix yet, null = done.
  const fitHomeRef = useRef(undefined);
  const darkRef = useRef(dark);
  // Map overlay colours from the design kit (brand/BRAND.md).
  const P = dark
    ? { panel: 'rgba(28,28,30,0.9)', solid: 'rgba(28,28,30,0.97)', line: 'rgba(245,245,247,0.16)', ink: '#f5f5f7', sub: '#a1a1a6', active: '#3a3a3c', input: '#2c2c2e', link: '#5aaeff', open: '#4ade80', closed: '#f87171', shadow: '0 8px 30px rgba(0,0,0,.35)' }
    : { panel: 'rgba(255,255,255,0.92)', solid: 'rgba(255,255,255,0.98)', line: 'rgba(29,29,31,0.14)', ink: '#1d1d1f', sub: '#6e6e73', active: '#e5e5ea', input: '#f5f5f7', link: '#1462e0', open: '#15803d', closed: '#b91c1c', shadow: '0 8px 30px rgba(29,29,31,.15)' };
  const activePopupRef = useRef(null);
  const fetchCountRef = useRef(0);

  const [center, setCenter] = useState(initPos);
  const [userPosition, setUserPosition] = useState(storedGeo ? { lat: storedGeo.lat, lon: storedGeo.lon } : null);
  const [locLabel, setLocLabel] = useState('Locating\u2026');
  const [geoState, setGeoState] = useState('checking');
  const [isLocating, setIsLocating] = useState(false);
  const isLocatingRef = useRef(false);
  const STATIC_PLACE_CATEGORIES = new Set(['education', 'cemetery', 'recreation', 'place', 'venue']);
  const [payload, setPayload] = useState({ incidents: [], trafficIncidents: [], earthquakes: [], events: [], markets: [], newsArticles: [], crimeIncidents: [], localEvents: [], weatherAlerts: [], wildfires: [], flights: [], aqiReadings: [], emergencyIncidents: [], storms: [], noFlights: false });
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [search, setSearch] = useState('');
  const [searchError, setSearchError] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [showPlaces, setShowPlaces] = useState(false);
  // How far back timed layers (incidents, crime, quakes) reach. 0 = any time. Same choices as the apps.
  const [windowHours, setWindowHours] = useState(() => { try { return Number(localStorage.getItem('mapWindowHours')) || 0; } catch { return 0; } });
  const [showFilter, setShowFilter] = useState(false);
  // Places you keep an eye on, kept in this browser. Same idea as SavedPlaces.swift.
  const [savedPlaces, setSavedPlaces] = useState(() => { try { return JSON.parse(localStorage.getItem('savedPlaces') || '[]'); } catch { return []; } });
  const storeSaved = (next) => { setSavedPlaces(next); try { localStorage.setItem('savedPlaces', JSON.stringify(next)); } catch { /* private mode */ } };
  const [places, setPlaces] = useState([]);
  const [streetPlaces, setStreetPlaces] = useState([]);
  const [placesLoading, setPlacesLoading] = useState(false);
  const [placesError, setPlacesError] = useState('');
  const [placesQuery, setPlacesQuery] = useState('');
  const [placesSection, setPlacesSection] = useState('places');
  const [placesCenter, setPlacesCenter] = useState(null);
  const autoRetriedRef = useRef(false);
  const visibilityHandlerRef = useRef(null);
  // Grayscale basemap is the permanent Gotham look — colored data markers ride
  // on top. No user toggle; the monochrome map is the brand identity.

  useEffect(() => { centerRef.current = center; }, [center]);

  useEffect(() => {
    try { sawGeoGrantedRef.current = localStorage.getItem('epiphany_geo_granted') === '1'; } catch { sawGeoGrantedRef.current = false; }
  }, []);

  // Only GPS fixes get persisted — IP-derived guesses are session-only.
  const persistGeo = useCallback((next, label) => {
    try { localStorage.setItem(LAST_GEO_KEY, JSON.stringify({ ...next, label, source: 'gps', ts: Date.now() })); } catch {}
  }, []);

  const doFlyTo = useCallback((params) => {
    if (mapInstanceRef.current) mapInstanceRef.current.flyTo(params);
    else pendingFlyRef.current = params;
  }, []);

  // IP geolocation is ISP-level (can be a town over). Center the map and label
  // it, but never treat it as the user's position and never persist it — the
  // locate button must not fly here. Used as the GPS fallback and, when
  // autoGeo is false (pre-auth landing), as the only location source.
  const ipLocate = useCallback(async () => {
    try {
      const json = await fetch('https://ipapi.co/json/').then(r => r.json());
      const isJunk = (lat, lon) => Math.abs(lat - IP_GEO_JUNK.lat) < 0.01 && Math.abs(lon - IP_GEO_JUNK.lon) < 0.01;
      if (typeof json?.latitude === 'number' && typeof json?.longitude === 'number' && !isJunk(json.latitude, json.longitude)) {
        const next = { lat: json.latitude, lon: json.longitude };
        setCenter(next);
        doFlyTo({ center: [next.lon, next.lat], zoom: IP_FALLBACK_ZOOM, offset: [0, 120], duration: 850 });
        setLocLabel(json.city ? `${json.city} (IP approx)` : 'IP approx');
        return;
      }
    } catch { /* fall through to the default centre */ }
    setCenter(DEFAULT_CENTER);
    setLocLabel('Location unavailable');
  }, [doFlyTo]);

  // Autocomplete: debounced Nominatim lookup biased to the bbox the user is
  // currently looking at, rendered through a native <datalist> (no popup code,
  // no dependency, correct keyboard behaviour for free).
  useEffect(() => {
    const q = search.trim();
    if (q.length < 3) { setSuggestions([]); return undefined; }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const b = mapInstanceRef.current?.getBounds();
        const viewbox = b ? `&viewbox=${b.getWest()},${b.getNorth()},${b.getEast()},${b.getSouth()}` : '';
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=6${viewbox}`,
          { signal: ctrl.signal },
        );
        const hits = await res.json();
        setSuggestions(Array.isArray(hits) ? hits : []);
      } catch { /* keep whatever we had; search still works without hints */ }
    }, 300);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [search]);

  async function handleSearch(e) {
    e.preventDefault();
    const q = search.trim();
    if (!q) return;
    // Picking a suggestion gives us coords already -- skip the round trip.
    const picked = suggestions.find((s) => s.display_name === q);
    if (picked) {
      mapInstanceRef.current?.flyTo({ center: [+picked.lon, +picked.lat], zoom: 11, duration: 900 });
      setSearch('');
      return;
    }
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=1`);
      const [hit] = await res.json();
      if (!hit) { setSearchError(true); setTimeout(() => setSearchError(false), 2000); return; }
      mapInstanceRef.current?.flyTo({ center: [+hit.lon, +hit.lat], zoom: 11, duration: 900 });
      setSearch('');
    } catch { setSearchError(true); setTimeout(() => setSearchError(false), 2000); }
  }

  async function loadPlaces() {
    const c = mapInstanceRef.current?.getCenter();
    if (!c) return;
    setPlacesLoading(true);
    setPlacesError('');
    setPlacesCenter({ lat: c.lat, lon: c.lng });
    try {
      const response = await fetch(apiPath(`/api/places?lat=${c.lat}&lon=${c.lng}`));
      if (!response.ok) throw new Error('Places are temporarily unavailable');
      const data = await response.json();
      setPlaces(data.places || []);
    } catch (error) {
      setPlacesError(error.message);
    } finally {
      setPlacesLoading(false);
    }
  }

  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setGeoState('unsupported');
      setLocLabel('Geolocation unsupported');
      return undefined;
    }
    // Guard against overlapping requests (e.g. rapid clicks on the locate button).
    if (isLocatingRef.current) return undefined;
    isLocatingRef.current = true;
    setIsLocating(true);

    let resolved = false;
    const finish = () => {
      resolved = true;
      isLocatingRef.current = false;
      setIsLocating(false);
    };
    // Safety net: some browsers (notably WKWebView with enableHighAccuracy)
    // occasionally never invoke either getCurrentPosition callback, which
    // would otherwise leave the locate button permanently stuck/disabled.
    const watchdog = setTimeout(() => {
      if (resolved) return;
      finish();
      setLocLabel((l) => (l === 'Locating…' ? 'Location unavailable' : l));
    }, 10000);

    const bridgeTimer = storedGeo
      ? setTimeout(() => {
          if (resolved) return;
          const next = { lat: storedGeo.lat, lon: storedGeo.lon };
          setCenter(next);
          setUserPosition(next);
          setLocLabel(storedGeo.label || 'Recent location');
          setGeoState('cached');
          // Skip flyTo if map already initialized at storedGeo (no visible jump)
          const cur = centerRef.current;
          if (Math.abs(cur.lat - next.lat) > 0.001 || Math.abs(cur.lon - next.lon) > 0.001) {
            doFlyTo({ center: [next.lon, next.lat], zoom: CACHE_DETAIL_ZOOM, offset: [0, 120], duration: 700 });
          }
        }, 1500)
      : null;

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(watchdog);
        if (bridgeTimer) clearTimeout(bridgeTimer);
        const next = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        if (fitHomeRef.current === undefined) fitHomeRef.current = next;
        setCenter(next);
        setUserPosition(next);
        // Skip flyTo if map already centered near this position (avoids jump on iOS)
        const cur = centerRef.current;
        if (Math.abs(cur.lat - next.lat) > 0.005 || Math.abs(cur.lon - next.lon) > 0.005) {
          doFlyTo({ center: [next.lon, next.lat], zoom: GEO_DETAIL_ZOOM, offset: [0, 120], duration: 850 });
        }
        setLocLabel('Current location');
        setGeoState('granted');
        persistGeo(next, 'Current location');
        try { localStorage.setItem('epiphany_geo_granted', '1'); sawGeoGrantedRef.current = true; } catch {}
        finish();
      },
      async (geoErr) => {
        clearTimeout(watchdog);
        if (bridgeTimer) clearTimeout(bridgeTimer);
        setGeoState(geoErr?.code === 1 ? 'denied' : 'unavailable');
        if (storedGeo) {
          setCenter({ lat: storedGeo.lat, lon: storedGeo.lon });
          setUserPosition({ lat: storedGeo.lat, lon: storedGeo.lon });
          setLocLabel(storedGeo.label || 'Last known location');
          doFlyTo({ center: [storedGeo.lon, storedGeo.lat], zoom: CACHE_DETAIL_ZOOM, offset: [0, 120], duration: 700 });
          finish();
          return;
        }
        try {
          await ipLocate();
        } finally {
          finish();
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
    return () => {
      clearTimeout(watchdog);
      if (bridgeTimer) clearTimeout(bridgeTimer);
      isLocatingRef.current = false;
    };
  }, [doFlyTo, ipLocate, persistGeo, storedGeo]);

  // ponytail: pre-auth (autoGeo=false) never touches navigator.geolocation, so a
  // marketing page can't fire a permission prompt — or bank a denial the signed-in
  // app then inherits. IP centring only until the user is actually in the product.
  useEffect(() => {
    if (!autoGeo) { ipLocate(); return undefined; }
    return requestLocation();
  }, [autoGeo, ipLocate, requestLocation]);

  useEffect(() => {
    // Querying permission state never prompts, even pre-auth, so if the user already
    // granted location (e.g. signed in before) the landing page can use it instead of
    // city-level IP geocoding, with no new permission dialog on a marketing page.
    if (!navigator.permissions?.query) return;
    let statusRef = null;
    const onChange = () => {
      if (statusRef?.state !== 'granted') return;
      setGeoState('granted');
      requestLocation();
      if (!sawGeoGrantedRef.current) {
        try { localStorage.setItem('epiphany_geo_granted', '1'); } catch {}
        sawGeoGrantedRef.current = true;
      }
    };
    navigator.permissions.query({ name: 'geolocation' }).then((status) => {
      statusRef = status;
      setGeoState(status.state);
      if (typeof status.addEventListener === 'function') status.addEventListener('change', onChange);
      else status.onchange = onChange;
    }).catch(() => {});
    return () => {
      if (!statusRef) return;
      if (typeof statusRef.removeEventListener === 'function') statusRef.removeEventListener('change', onChange);
      else if (statusRef.onchange === onChange) statusRef.onchange = null;
    };
  }, [autoGeo, requestLocation]);

  useEffect(() => {
    setMapError(false);
    let map;
    (async () => {
      try {
        const maplibregl = (await import('maplibre-gl')).default;
        await import('maplibre-gl/dist/maplibre-gl.css');
        if (!mapRef.current || mapInstanceRef.current) return;
        maplibreRef.current = maplibregl;
        const initCenter = centerRef.current;
        map = new maplibregl.Map({
          container: mapRef.current,
          style: darkRef.current
            ? 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json'
            : 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
          center: [initCenter.lon, initCenter.lat],
          zoom: initZoom,
          interactive: true,
          attributionControl: { compact: true }, // OpenStreetMap and CARTO need on-map credit
          pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        });
        // The landing map is inert, so zoom buttons there did nothing.
        if (chrome) map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-left');
        // Moved by hand: leave the zoom alone from here on. Only gestures and the zoom buttons carry originalEvent.
        map.on('movestart', (e) => { if (e.originalEvent && fitHomeRef.current) fitHomeRef.current = null; });
        map.on('moveend', () => {
          const c = map.getCenter();
          setCenter((prev) => {
            if (Math.abs(prev.lat - c.lat) < 0.08 && Math.abs(prev.lon - c.lng) < 0.08) return prev;
            return { lat: c.lat, lon: c.lng };
          });
        });
        mapInstanceRef.current = map;
        setMapLoaded(true);
        if (onMapReady) onMapReady(map);
        map.on('load', () => {
          // Landing backdrop: place labels collided with the hero copy on top of it.
          if (!chrome) {
            for (const layer of map.getStyle().layers) {
              if (layer.type === 'symbol') map.setLayoutProperty(layer.id, 'visibility', 'none');
            }
          }
          if (pendingFlyRef.current) {
            map.flyTo(pendingFlyRef.current);
            pendingFlyRef.current = null;
          }
        });
        // Mobile Safari/Chrome drop the WebGL context under memory pressure,
        // leaving a black canvas while the rest of the shell renders fine.
        const canvas = map.getCanvas();
        canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); });
        canvas.addEventListener('webglcontextrestored', () => { map.triggerRepaint(); });
        const onVisible = () => {
          if (document.visibilityState === 'visible' && mapInstanceRef.current) {
            mapInstanceRef.current.resize();
            mapInstanceRef.current.triggerRepaint();
          }
        };
        document.addEventListener('visibilitychange', onVisible);
        visibilityHandlerRef.current = onVisible;
        map.on('error', () => {
          // One automatic re-init before surfacing the retry overlay
          if (!autoRetriedRef.current) {
            autoRetriedRef.current = true;
            setRetryKey(k => k + 1);
          } else {
            setMapError(true);
          }
        });
      } catch (err) {
        console.warn('Backdrop map failed:', err.message);
        setMapError(true);
      }
    })();
    return () => {
      markersRef.current.forEach(m => m.remove());
      markersRef.current = [];
      flightMarkersRef.current.forEach(entry => entry.marker.remove());
      flightMarkersRef.current = [];
      if (visibilityHandlerRef.current) {
        document.removeEventListener('visibilitychange', visibilityHandlerRef.current);
        visibilityHandlerRef.current = null;
      }
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
        setMapLoaded(false);
      }
    };
  }, [retryKey]);

  // Swap basemap style on theme change without destroying the map
  useEffect(() => {
    darkRef.current = dark;
    const map = mapInstanceRef.current;
    if (!map) return;
    const style = dark
      ? 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json'
      : 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json';
    map.setStyle(style);
    // Re-add heatmap source/layer after style swap
    map.once('style.load', () => {
      fetchCountRef.current += 1;
      setMapLoaded((v) => !v);
      setMapLoaded(true);
    });
  }, [dark]);

  useEffect(() => {
    if (!containerRef.current || !mapInstanceRef.current) return;
    const observer = new ResizeObserver(() => {
      mapInstanceRef.current?.resize();
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [mapLoaded]);

  useEffect(() => {
    let cancelled = false;
    const fetchSituation = async () => {
      try {
        const bbox = { lamin: center.lat - 1, lomin: center.lon - 1, lamax: center.lat + 1, lomax: center.lon + 1 };
        const bboxQ = `lamin=${bbox.lamin}&lomin=${bbox.lomin}&lamax=${bbox.lamax}&lomax=${bbox.lomax}`;
        // First hit after a quiet spell can be slow; keep the timeout generous.
        // Retry once with a longer timeout, then return FAILED (null) so the
        // merge below keeps last-known-good data instead of blanking the layer.
        // A successful-but-empty response is distinct from FAILED and DOES clear.
        const FAILED = null;
        const safeFetch = async (url) => {
          for (let attempt = 0; attempt < 2; attempt++) {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), attempt === 0 ? 6000 : 12000);
            try {
              const r = await fetch(url, { signal: ctrl.signal });
              clearTimeout(timer);
              if (!r.ok) { console.warn(`[map] ${url} returned ${r.status}`); return FAILED; }
              return await r.json();
            } catch (err) {
              clearTimeout(timer);
              if (attempt === 1) {
                console.warn(`[map] ${url} failed after retry:`, err.message);
                return FAILED;
              }
              // backoff before retry
              await new Promise(res => setTimeout(res, 600));
            }
          }
          return FAILED;
        };
        const [inc, traffic, eq, ev, mk, news, crime, localEv, weather, fires, fl, aqi, emerg, st] = await Promise.all([
          safeFetch(apiPath(`/api/incidents?lat=${center.lat}&lon=${center.lon}&${bboxQ}`)),
          safeFetch(apiPath(`/api/traffic?lat=${center.lat}&lon=${center.lon}&${bboxQ}&resolved=1`)),
          safeFetch(apiPath(`/api/earthquakes?lat=${center.lat}&lon=${center.lon}&radius=500`)),
          safeFetch(apiPath(`/api/events?lat=${center.lat}&lon=${center.lon}`)),
          safeFetch(apiPath('/api/markets')),
          safeFetch(apiPath(`/api/news?lat=${center.lat}&lon=${center.lon}`)),
          safeFetch(apiPath(`/api/crime?lat=${center.lat}&lon=${center.lon}`)),
          safeFetch(apiPath(`/api/local-events?lat=${center.lat}&lon=${center.lon}`)),
          safeFetch(apiPath(`/api/weather-alerts?lat=${center.lat}&lon=${center.lon}`)),
          safeFetch(apiPath(`/api/wildfires?lat=${center.lat}&lon=${center.lon}`)),
          safeFetch(apiPath(`/api/flights?${bboxQ}`)),
          safeFetch(apiPath(`/api/aqi?lat=${center.lat}&lon=${center.lon}`)),
          safeFetch(apiPath(`/api/emergency?lat=${center.lat}&lon=${center.lon}&${bboxQ}`)),
          safeFetch(apiPath('/api/storms')),
        ]);
        if (!cancelled) {
          fetchCountRef.current += 1;
          // Merge: a failed endpoint (null) keeps the prior layer so markers
          // never blink out mid-poll. Only a real response replaces the layer.
          setPayload((prev) => {
            const merge = (resp, key, prevArr) => (resp == null ? prevArr : (resp[key] || []));
            return {
              at: { lat: center.lat, lon: center.lon },
              incidents: merge(inc, 'incidents', prev.incidents),
              trafficIncidents: merge(traffic, 'incidents', prev.trafficIncidents),
              earthquakes: merge(eq, 'earthquakes', prev.earthquakes),
              events: merge(ev, 'events', prev.events),
              markets: mk == null ? prev.markets : (Array.isArray(mk) ? mk.slice(0, 60) : []),
              newsArticles: news == null ? prev.newsArticles : (Array.isArray(news?.articles) ? news.articles : []),
              crimeIncidents: merge(crime, 'incidents', prev.crimeIncidents),
              localEvents: merge(localEv, 'events', prev.localEvents),
              weatherAlerts: merge(weather, 'alerts', prev.weatherAlerts),
              wildfires: merge(fires, 'fires', prev.wildfires),
              flights: merge(fl, 'states', prev.flights),
              flightsAt: fl == null ? prev.flightsAt : Date.now() - (fl.meta?.cacheAgeMs || 0),
              noFlights: fl == null ? prev.noFlights : (fl.noFlights === true),
              aqiReadings: merge(aqi, 'readings', prev.aqiReadings),
              emergencyIncidents: merge(emerg, 'incidents', prev.emergencyIncidents),
              storms: merge(st, 'storms', prev.storms),
            };
          });
        }
      } catch {
        if (!cancelled) setPayload(emptyPayload());
      }
    };
    fetchSituation();
    const id = setInterval(fetchSituation, 120000);
    return () => { cancelled = true; clearInterval(id); };
  }, [center.lat, center.lon]);

  // Once per visit, when the events around you first land: zoom out until enough of them show.
  useEffect(() => {
    const map = mapInstanceRef.current;
    const home = fitHomeRef.current;
    if (!autoGeo || !map || !home || !payload.at || km(home, payload.at) > 5) return;
    const fit = () => {
      if (fitHomeRef.current !== home) return;
      fitHomeRef.current = null;
      const c = map.getCenter();
      if (km(home, { lat: c.lat, lon: c.lng }) > 15) return; // a search already took the map elsewhere
      const on = (layer, items) => (mapLayers[layer] === false ? [] : items);
      const reach = eventReach(home, [
        ...on('incidents', payload.incidents.filter((i) => i.category === 'construction' && inWindow(i.reported_at ?? i.reportedAt, windowHours))),
        ...on('incidents', payload.emergencyIncidents),
        ...on('traffic', payload.trafficIncidents.map((t) => t.position || {})),
        ...on('crime', payload.crimeIncidents.filter((i) => inWindow(i.timestamp, windowHours))),
        ...on('localEvents', payload.localEvents.filter((e) => e.kind === 'event')),
        ...on('earthquakes', payload.earthquakes.filter((q) => inWindow(q.time, windowHours))),
        ...on('wildfires', payload.wildfires),
      ].map(extractCoords).filter(Boolean));
      if (reach == null) return;
      // Padding leaves room for the 120px the map sits above you, as in the fly-to.
      const camera = map.cameraForBounds(
        [[home.lon - reach, home.lat - reach], [home.lon + reach, home.lat + reach]],
        { padding: { top: 140, bottom: 140, left: 40, right: 40 }, maxZoom: GEO_DETAIL_ZOOM },
      );
      if (!camera || camera.zoom > map.getZoom() - 0.3) return;
      map.easeTo({ center: [home.lon, home.lat], zoom: camera.zoom, offset: [0, 120], duration: 900 });
    };
    // Let the flight to your location land first.
    if (map.isMoving() || pendingFlyRef.current) map.once('moveend', fit);
    else fit();
  }, [payload, userPosition, mapLoaded]);

  // User pin + local pulse -- render immediately on map load, no API dependency
  const userMarkersRef = useRef([]);
  const prevPayloadRef = useRef('');
  const maplibreRef = useRef(null);
  // Each entry: { marker, el, flight, lat, lon, velocity, heading, blend }; see utils/flightMotion
  const flightMarkersRef = useRef([]);

  // maplibreRef is set during map init effect above

  useEffect(() => {
    if (!mapInstanceRef.current || !maplibreRef.current) return;

    userMarkersRef.current.forEach(m => m.remove());
    userMarkersRef.current = [];

    const maplibregl = maplibreRef.current;
    const addUserMarker = (css, title, data, lon, lat) =>
      createMarker(maplibregl, mapInstanceRef.current, userMarkersRef.current, css, title, data, lon, lat, null, activePopupRef);

    if (userPosition) {
      addUserMarker(
        'width:10px;height:14px;background-image:url("data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 28 42\'><defs><radialGradient id=\'rg\' cx=\'40%25\' cy=\'35%25\' r=\'60%25\'><stop offset=\'0\' stop-color=\'%23ff6961\'/><stop offset=\'1\' stop-color=\'%23cc0000\'/></radialGradient><filter id=\'ds\'><feDropShadow dx=\'0\' dy=\'0.8\' stdDeviation=\'1\' flood-opacity=\'0.35\'/></filter></defs><ellipse cx=\'14\' cy=\'40\' rx=\'5\' ry=\'1.8\' fill=\'%23000\' opacity=\'.2\'/><line x1=\'14\' y1=\'22\' x2=\'14\' y2=\'39\' stroke=\'%23888\' stroke-width=\'2\' stroke-linecap=\'round\'/><circle cx=\'14\' cy=\'13\' r=\'12\' fill=\'url(%23rg)\' filter=\'url(%23ds)\'/><circle cx=\'11\' cy=\'10\' r=\'3.5\' fill=\'white\' opacity=\'.45\'/></svg>");background-size:contain;background-repeat:no-repeat;cursor:pointer;',
        'you',
        { type: 'location', title: 'You', detail: locLabel, level: 'local', source: geoState === 'granted' ? 'Browser Geolocation' : 'IP Geolocation', link: `https://www.google.com/maps/@${userPosition.lat},${userPosition.lon},15z` },
        userPosition.lon, userPosition.lat
      );

    }

    return () => { userMarkersRef.current.forEach(m => m.remove()); userMarkersRef.current = []; };
  }, [userPosition, locLabel, geoState, mapLoaded]);

  // Cluster granularity must track zoom, but zoom alone previously never
  // re-triggered the marker-build effect below (only payload/center/layer
  // toggles did). Bump this on zoomend (debounced) so clusters re-split as
  // the user zooms in, even with no other change.
  const [zoomTick, setZoomTick] = useState(0);
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    let t;
    const onZoomEnd = () => {
      clearTimeout(t);
      t = setTimeout(() => setZoomTick((z) => z + 1), 200);
    };
    map.on('zoomend', onZoomEnd);
    return () => { clearTimeout(t); map.off('zoomend', onZoomEnd); };
  }, [mapLoaded]);

  // Smart zoom-based decimation helper
  const decimateByZoom = useCallback((array, maxCount, zoom) => {
    if (!array || array.length === 0) return array;
    if (zoom >= 12) return array.slice(0, maxCount); // Full detail at high zoom
    if (zoom >= 10) return array.slice(0, Math.ceil(maxCount * 0.5)); // 50% at medium zoom
    return array.slice(0, Math.ceil(maxCount * 0.25)); // 25% at low zoom
  }, []);

  // Shops, food, parks around the centre, drawn at street zoom. Its own fetch: Overpass is slow and must not hold the other layers.
  // ponytail: web only; iPhone and Mac need the same layer in a native build.
  const streetKey = `lat=${center.lat.toFixed(2)}&lon=${center.lon.toFixed(2)}`;
  useEffect(() => {
    let cancelled = false;
    fetch(apiPath(`/api/places?${streetKey}`))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d?.places) setStreetPlaces(d.places); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [streetKey]);

  // API-dependent markers
  useEffect(() => {
    if (!mapInstanceRef.current || !maplibreRef.current) return;

    const currentZoom = mapInstanceRef.current?.getZoom?.() || 11;
    const payloadKey = JSON.stringify({
      i: payload.incidents.length,
      t: payload.trafficIncidents.length,
      tr: payload.trafficIncidents.filter(t => t.status === 'resolved').map(t => t.id).join('|'),
      e: payload.earthquakes.length,
      ev: payload.events.length,
      m: payload.markets.length,
      n: payload.newsArticles.length,
      cr: payload.crimeIncidents.length,
      le: payload.localEvents.length,
      sp: streetPlaces.map((p) => p.id).join('|'),
      wa: payload.weatherAlerts.length,
      wf: payload.wildfires.length,
      fl: payload.flights.length,
      flightFix: payload.flights.slice(0, 120).map(f => `${f.icao24 || f.callsign}:${f.lat},${f.lon}`).join('|'),
      em: payload.emergencyIncidents.length,
      c: `${center.lat.toFixed(3)},${center.lon.toFixed(3)}`,
      ml: Object.keys(mapLayers).filter(k => mapLayers[k] !== false).join(','),
      z: zoomTick,
    });

    if (prevPayloadRef.current === payloadKey) return;
    prevPayloadRef.current = payloadKey;

    const maplibregl = maplibreRef.current;
    // Add-then-remove: build the new marker set first, drop the old set only
    // after the new one is on the map, so there is never an empty frame.
    const staleMarkers = markersRef.current;
    const staleFlights = new Map(flightMarkersRef.current.map(entry => [entry.id, entry]));
    markersRef.current = [];
    flightMarkersRef.current = [];

    const addMarker = (css, title, data, lon, lat, layerType, content = '') =>
      createMarker(maplibregl, mapInstanceRef.current, markersRef.current, css, title, data, lon, lat, layerType, activePopupRef, content);

    // Clusters nearby points of a layer into count badges, returns only the
    // unclustered items (for the caller to render individually as before).
    const clusterLayer = (items, maxCount, coordsFn, color) =>
      clusterPoints(decimateByZoom(items, maxCount, currentZoom), currentZoom, coordsFn)
        .map((c) => {
          if (c.cluster) {
            addClusterMarker(maplibregl, mapInstanceRef.current, markersRef.current, c.lon, c.lat, c.count, color);
            return null;
          }
          return c.item;
        })
        .filter(Boolean);

    if (mapLayers.incidents !== false)
    clusterLayer(payload.incidents.filter((inc) => inWindow(inc.reported_at ?? inc.reportedAt, windowHours)), 80, (inc) => extractCoords(inc), '#f59e0b').forEach((inc) => {
      if (inc.lon == null || inc.lat == null) return;
      const t = inc.type || 'incident';
      const cat = inc.category || 'infrastructure';
      const isConstruction = cat === 'construction';
      const isPolice = t === 'police';
      const isHospital = t === 'hospital';
      const isFire = t === 'fire_station' || t === 'ambulance_station' || t === 'ses_station';
      const isBarrier = t === 'toll_booth' || t === 'border_control';
      const isAirport = t === 'airport' || cat === 'airport';
      const isTransit = t === 'train_station' || t === 'bus_station' || cat === 'transit';
      const isMuseum = t === 'museum' || cat === 'cultural';
      const isInfra = !isConstruction;
      const emoji = isConstruction ? '🚧' : isPolice ? '🚓' : isHospital ? '🏥' : isFire ? '🚒' : isBarrier ? '🛂' : isAirport ? '🛫' : isTransit ? '🚉' : isMuseum ? '🏛️' : '⚠️';
      const css = isConstruction
        ? 'width:44px;height:6px;border-radius:999px;background:#f59e0b;border:1px solid rgba(0,0,0,0.22);transform:rotate(-22deg);animation:pulse-amber 1.8s infinite;'
        : isPolice
        ? `width:${isInfra ? 8 : 12}px;height:${isInfra ? 8 : 12}px;border-radius:50%;background:#3b82f6;border:2px solid rgba(255,255,255,${isInfra ? 0.3 : 0.6});opacity:${isInfra ? 0.6 : 1};`
        : isHospital
        ? `width:${isInfra ? 10 : 14}px;height:${isInfra ? 10 : 14}px;border-radius:3px;background:#ef4444;border:2px solid rgba(255,255,255,${isInfra ? 0.3 : 0.6});opacity:${isInfra ? 0.6 : 1};`
        : isFire
        ? `width:${isInfra ? 8 : 12}px;height:${isInfra ? 8 : 12}px;border-radius:50%;background:#f97316;border:2px solid rgba(255,255,255,${isInfra ? 0.3 : 0.6});opacity:${isInfra ? 0.6 : 1};`
        : isBarrier
        ? 'width:10px;height:10px;border-radius:2px;background:#6b7280;border:2px solid rgba(255,255,255,0.5);'
        : isAirport
        ? 'width:22px;height:22px;background:transparent;font-size:16px;line-height:22px;text-align:center;display:flex;align-items:center;justify-content:center;'
        : isTransit
        ? 'width:10px;height:10px;border-radius:2px;background:#C2A878;border:2px solid rgba(255,255,255,0.5);'
        : isMuseum
        ? 'width:10px;height:10px;border-radius:50%;background:#C2A878;border:2px solid rgba(255,255,255,0.5);'
        : 'width:10px;height:10px;border-radius:50%;background:#f59e0b;border:2px solid rgba(255,255,255,0.5);animation:pulse-amber 1.8s infinite;';
      const label = inc.title || (isPolice ? 'POLICE' : isHospital ? 'HOSPITAL' : isFire ? 'FIRE/EMS' : isBarrier ? 'CHECKPOINT' : isAirport ? 'AIRPORT' : isTransit ? 'TRANSIT' : t.toUpperCase());
      addMarker(
        EMOJI_CSS,
        inc.description || inc.title || t,
        { type: t, title: label, detail: inc.description || label, level: cat === 'construction' ? 'active' : 'infrastructure', source: 'OpenStreetMap / Overpass', link: mapsLink(inc.lat, inc.lon), linkLabel: 'Get Directions' },
        inc.lon, inc.lat, 'incidents',
        isAirport ? '✈' : '', emoji
      );
    });

    if (mapLayers.traffic !== false)
    clusterLayer(payload.trafficIncidents, 60, (inc) => extractCoords(inc.position || {}), '#f59e0b').forEach((inc) => {
      const p = inc.position;
      if (!p || p.lon == null || p.lat == null) return;
      addMarker(
        EMOJI_CSS,
        inc.description || inc.type || 'traffic incident',
        { type: 'traffic', title: [(inc.type || 'traffic'), inc.status].filter(Boolean).join(' · ').toUpperCase(), detail: inc.description || 'Traffic incident', level: 'local', source: inc.source || 'Traffic feed', link: inc.url || mapsLink(p.lat, p.lon), linkLabel: inc.url ? 'Open source' : 'Get Directions' },
        p.lon, p.lat, 'traffic', inc.status === 'resolved' ? '✅' : '🚗'
      );
    });

    if (mapLayers.earthquakes !== false)
    clusterLayer(payload.earthquakes.filter((eq) => inWindow(eq.time, windowHours)), 120, (eq) => extractCoords(eq), '#ef4444').forEach((eq) => {
      if (eq.lon == null || eq.lat == null) return;
      const size = Math.max(10, Math.min(18, (eq.mag || 0) * 2.4));
      addMarker(
        EMOJI_CSS,
        `M${eq.mag} ${eq.place || ''}`,
        { type: 'seismic', title: `M${eq.mag?.toFixed?.(1) ?? eq.mag}`, detail: [eq.place || 'Earthquake', ago(eq.time)].filter(Boolean).join(' · '), level: (eq.mag || 0) >= 6 ? 'high' : (eq.mag || 0) >= 4 ? 'elevated' : 'monitor', source: 'USGS Earthquake Catalog', link: eq.url || 'https://earthquake.usgs.gov/earthquakes/map/' },
        eq.lon, eq.lat, 'earthquakes', '🫨'
      );
    });

    if (mapLayers.news !== false)
    decimateByZoom(payload.events, 120, currentZoom).forEach((ev) => {
      // Use server-provided country centroid first, fall back to title keyword match
      let coords = (typeof ev.lat === 'number' && typeof ev.lon === 'number')
        ? { lat: ev.lat, lon: ev.lon, label: ev.country || 'Global' }
        : geoKeywordMatch(ev.title);
      if (!coords) return;
      addMarker(
        EMOJI_CSS,
        `${coords.label}: ${ev.title}`,
        { type: 'event', title: ev.country ? `[${ev.country}] ${coords.label}` : coords.label, detail: ev.title, level: 'global', source: 'GDELT / News feed', link: ev.url || 'https://www.gdeltproject.org/' },
        coords.lon, coords.lat, 'news', '🌐'
      );
    });

    if (mapLayers.news !== false)
    decimateByZoom(payload.newsArticles, 120, currentZoom).forEach((article) => {
      let target = geoKeywordMatch(article.title);
      if (!target && typeof article.lat === 'number' && typeof article.lon === 'number') {
        const dist = Math.abs(article.lat - center.lat) + Math.abs(article.lon - center.lon);
        if (dist < 3) target = { lat: article.lat, lon: article.lon, label: article.source || 'News' };
      }
      if (!target) return; // Only show news with real coordinates
      const pubTime = article.publishedAt ? new Date(article.publishedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      const detail = [article.source, pubTime].filter(Boolean).join(' · ');
      addMarker(
        EMOJI_CSS,
        article.title,
        { type: 'news', title: article.title || 'News', detail: detail || 'News article', level: 'global', source: article.source || 'News', link: article.url || 'https://www.gdeltproject.org/' },
        target.lon, target.lat, 'news', '📰'
      );
    });

    // Crime incidents
    if (mapLayers.crime !== false)
    clusterLayer(payload.crimeIncidents.filter((crime) => inWindow(crime.timestamp, windowHours)), 80, (crime) => extractCoords(crime), '#ef4444').forEach((crime, i) => {
      const c = extractCoords(crime);
      if (!c) return;
      const { lat, lon } = c;
      addMarker(
        EMOJI_CSS,
        crime.title || 'Crime',
        { type: 'crime', title: crime.title || 'Crime incident', detail: `${crime.category || 'Unknown'} -- ${crime.source || 'News'}${crime.timestamp ? ` -- ${new Date(crime.timestamp).toLocaleDateString()}` : ''}`, level: crime.severity || 'low', source: crime.source || 'Crime data', link: mapsLink(lat, lon), linkLabel: 'Get Directions' },
        lon, lat, 'crime', '🚨'
      );
    });

    // Local events
    if (mapLayers.localEvents !== false)
    // Cluster the full place feed. Slicing its first 80 entries made later
    // schools and landmarks disappear based on provider response order.
    // ponytail: static places (schools, parks, cemeteries) only past zoom 13,
    // same rule as iOS, so town-level view shows real events only.
    clusterPoints(
      currentZoom >= 13 ? payload.localEvents : payload.localEvents.filter(e => !STATIC_PLACE_CATEGORIES.has(e.category)),
      currentZoom, extractCoords
    ).map((c) => {
      if (c.cluster) {
        addClusterMarker(maplibregl, mapInstanceRef.current, markersRef.current, c.lon, c.lat, c.count, '#8CA0B3');
        return null;
      }
      return c.item;
    }).filter(Boolean).forEach((ev) => {
      const c = extractCoords(ev);
      if (!c) return;
      const { lat, lon } = c;
      addMarker(
        EMOJI_CSS,
        ev.title || (ev.kind === 'place' ? 'Place' : 'Event'),
        { type: 'local-event', title: ev.title || (ev.kind === 'place' ? 'Place' : 'Event'), detail: ev.description || ev.venue || ev.source || (ev.kind === 'place' ? 'Nearby place' : 'Nearby event'), level: ev.kind === 'place' ? 'place' : 'event', source: ev.source || 'Map data', link: ev.url || mapsLink(lat, lon), linkLabel: ev.url ? 'Open source' : 'Get Directions', image: ev.image || null },
        lon, lat, 'localEvents', ({ attraction: '⭐', recreation: '🌳', community: '📣', education: '🎓', cemetery: '🪦' })[ev.category] || (ev.kind === 'place' ? '📍' : '🎟️')
      );
    });

    if (mapLayers.localEvents !== false && currentZoom >= 13) {
      const drawn = new Set(payload.localEvents.map((e) => e.title));
      clusterPoints(streetPlaces.filter((p) => !drawn.has(p.title)), currentZoom, extractCoords).forEach((c) => {
        if (c.cluster) {
          addClusterMarker(maplibregl, mapInstanceRef.current, markersRef.current, c.lon, c.lat, c.count, '#8CA0B3');
          return;
        }
        const { title, category, lat, lon } = c.item;
        addMarker(
          EMOJI_CSS, title,
          { type: 'local-event', title, detail: category, level: 'place', source: 'OpenStreetMap', link: mapsLink(lat, lon), linkLabel: 'Get Directions' },
          lon, lat, 'localEvents', PLACE_EMOJI[category] || '📍'
        );
      });
    }

    // Emergency services (fire stations, hospitals, ambulances) — data from incidents.js Overpass
    if (mapLayers.incidents !== false)
    clusterLayer(payload.emergencyIncidents, 120, (inc) => extractCoords(inc.lat != null ? inc : (inc.position || {})), '#ef4444').forEach((inc) => {
      const lat = inc.lat ?? inc.position?.lat;
      const lon = inc.lon ?? inc.position?.lon;
      if (lat == null || lon == null) return;
      const icon = ({ hospital: '🏥', fire_station: '🚒', ambulance_station: '🚑' })[inc.type] || '🚨';
      const el = document.createElement('div');
      el.style.cssText = EMOJI_CSS;
      el.textContent = icon;
      el.title = inc.name || inc.type || 'Emergency service';
      el._layerType = 'incidents';
      const popup = new maplibreRef.current.Popup({ offset: 10, closeButton: false, maxWidth: '200px', className: 'epiphany-map-popup' })
        .setHTML(buildPopupHTML({ title: inc.name || inc.type, detail: inc.address, level: 'emergency services', source: 'OpenStreetMap' }));
      new maplibreRef.current.Marker({ element: el }).setLngLat([lon, lat]).setPopup(popup).addTo(mapInstanceRef.current);
      markersRef.current.push({ remove: () => el.remove() });
    });

    // Weather alerts
    if (mapLayers.weather !== false)
    clusterLayer(payload.weatherAlerts, 80, (wa) => extractCoords(wa), '#f59e0b').forEach((wa, i) => {
      const lat = wa.lat;
      const lon = wa.lon;
      if (lat == null || lon == null) return;
      addMarker(
        EMOJI_CSS,
        wa.event || 'Weather Alert',
        { type: 'weather', title: wa.event || 'Weather Alert', detail: [wa.headline || wa.event, ago(wa.sent)].filter(Boolean).join(' · '), level: wa.severity || 'Moderate', source: wa.source || 'Weather service', link: mapsLink(lat, lon), linkLabel: 'Get Directions' },
        lon, lat, 'weather', '⛈️'
      );
    });

    // Tropical storms (NHC): a pin at the centre; the cone and track are drawn as map layers below.
    if (mapLayers.storms !== false)
    (payload.storms || []).forEach((st) => {
      addMarker(EMOJI_CSS, st.name, { type: 'storm', title: `${st.kind} ${st.name}`, detail: [st.windKt && `${st.windKt} kt winds`, st.pressureMb && `${st.pressureMb} mb`, st.movement && `moving ${st.movement}`].filter(Boolean).join(' · '), level: /hurricane/i.test(st.kind) ? 'Severe' : 'Moderate', source: 'National Hurricane Center', link: 'https://www.nhc.noaa.gov/', linkLabel: 'NHC' }, st.lon, st.lat, 'storms', '🌀');
    });

    // Wildfires
    if (mapLayers.wildfires !== false)
    clusterLayer(payload.wildfires, 80, (fire) => extractCoords(fire), '#f97316').forEach((fire, i) => {
      if (fire.lat == null || fire.lon == null) return;
      addMarker(
        EMOJI_CSS,
        'Wildfire',
        { type: 'wildfire', title: 'Active Fire', detail: `Confidence: ${fire.confidence || 'Unknown'} -- ${fire.date || 'Recent'}`, level: 'elevated', source: 'NASA FIRMS', link: mapsLink(fire.lat, fire.lon), linkLabel: 'Get Directions' },
        fire.lon, fire.lat, 'wildfires', '🔥'
      );
    });

    // Flights — markers stored in flightMarkersRef for dead-reckoning animation
    if (mapLayers.flights !== false && Array.isArray(payload.flights)) {
      const flightAge = (Date.now() - (payload.flightsAt ?? Date.now())) / 1000;
      payload.flights.slice(0, 120).forEach((fl) => {
        if (fl.lat == null || fl.lon == null || mapLayers[flightKey(fl.kind)] === false) return;
        const id = fl.icao24 || fl.callsign;
        const retained = id && staleFlights.get(id);
        if (retained) {
          staleFlights.delete(id);
          if (retained.flight.lat !== fl.lat || retained.flight.lon !== fl.lon) retarget(retained, fl, flightAge);
          retained.flight = fl;
          retained.marker.setRotation((fl.heading ?? 45) - 45);
          flightMarkersRef.current.push(retained);
          return;
        }
        const cs = (fl.callsign || '').trim();
        const el = document.createElement('div');
        el.style.cssText = `width:20px;height:20px;background:transparent;font-size:16px;line-height:20px;text-align:center;display:flex;align-items:center;justify-content:center;cursor:pointer;`;
        el.textContent = '✈️';
        el._layerType = 'flights';
        const hoverTitle = `${cs || fl.icao24 || 'Aircraft'} | ${fl.altitude ? fl.altitude + 'ft' : '?ft'} | ${fl.velocity || '?'}kts | Hdg: ${fl.heading || '?'}°`;
        el.title = hoverTitle;
        let entry;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          if (activePopupRef?.current) activePopupRef.current.remove();
          const current = entry.flight;
          const callsign = (current.callsign || '').trim();
          const trackLink = callsign ? `https://www.flightaware.com/live/flight/${callsign}` : null;
          const aircraftDetail = [current.aircraftType, current.registration].filter(Boolean).join(' · ');
          const base = buildPopupHTML({ type: 'flight', title: callsign || current.icao24 || 'Aircraft', detail: `${aircraftDetail ? aircraftDetail + ' | ' : ''}Alt: ${current.altitude || '?'}ft | ${current.velocity || '?'}kts | Hdg: ${current.heading || '?'}°`, level: 'monitor', source: 'ADS-B', link: trackLink });
          const popup = new maplibreRef.current.Popup({ offset: 14, closeButton: true, maxWidth: '320px', className: 'epiphany-map-popup' })
            .setLngLat([entry.lon, entry.lat])
            .setHTML(base)
            .addTo(mapInstanceRef.current);
          activePopupRef.current = popup;
          if (callsign) {
            fetch(apiPath(`/api/flight-route?callsign=${encodeURIComponent(callsign)}`))
              .then((r) => r.json())
              .then(({ route }) => {
                if (route && activePopupRef.current === popup) popup.setHTML(base + routeHTML(route, { lat: entry.lat, lon: entry.lon }));
              })
              .catch(() => {});
          }
        });
        const at = currentFix(fl, flightAge);
        // The emoji plane points northeast, so it turns by heading minus 45. The marker does the turning: it owns the
        // element's transform. Subpixel, because a plane covers less than a pixel a frame and whole pixels look like hops.
        const mapMarker = new maplibreRef.current.Marker({ element: el, rotation: (fl.heading ?? 45) - 45, rotationAlignment: 'map', subpixelPositioning: true })
          .setLngLat([at.lon, at.lat]).addTo(mapInstanceRef.current);
        entry = {
          id,
          flight: fl,
          marker: mapMarker,
          el,
          lat: at.lat,
          lon: at.lon,
          velocity: fl.velocity,   // knots
          heading: fl.heading,     // degrees
          blend: 0,
        };
        flightMarkersRef.current.push(entry);
      });
    }

    // Emergency services (Waze + city CAD: police, fire, EMS, accidents)
    if (mapLayers.incidents !== false)
    clusterLayer(payload.emergencyIncidents, 120, (ev) => extractCoords(ev), '#94a3b8').forEach((ev) => {
      if (ev.lat == null || ev.lng == null) return;
      const cat = ev.category || 'alert';
      const icon = cat === 'police' ? 'P' : cat === 'fire' ? 'F' : cat === 'ems' ? 'E' : cat === 'accident' ? 'A' : cat === 'road_closed' ? 'X' : '!';
      const color = cat === 'police' ? '#3b82f6' : cat === 'fire' ? '#ef4444' : cat === 'ems' ? '#f97316' : cat === 'accident' ? '#f59e0b' : '#94a3b8';
      addMarker(
        EMOJI_CSS,
        ev.title,
        { type: 'emergency', title: ev.title, detail: `Source: ${ev.source || 'Live feed'} | ${ev.timestamp ? new Date(ev.timestamp).toLocaleTimeString() : ''}`, level: ev.severity || 'medium', source: ev.source || 'Emergency feed', link: null },
        ev.lng, ev.lat, 'incidents', icon, ({ police: '🚓', fire: '🔥', ems: '🚑', accident: '💥', road_closed: '⛔' })[cat] || '⚠️'
      );
    });

    // AQI readings
    if (mapLayers.aqi !== false)
    clusterLayer(payload.aqiReadings, 40, (reading) => extractCoords(reading), '#22c55e').forEach((reading) => {
      if (reading.lat == null || reading.lon == null) return;
      const aqi = reading.aqi || reading.value || 0;
      const aqiColor = aqi <= 50 ? '#22c55e' : aqi <= 100 ? '#eab308' : aqi <= 150 ? '#f97316' : '#ef4444';
      const aqiLevel = aqi <= 50 ? 'good' : aqi <= 100 ? 'moderate' : aqi <= 150 ? 'unhealthy (sensitive)' : 'unhealthy';
      const size = 28;
      addMarker(
        `width:${size}px;height:${size}px;border-radius:50%;background:${aqiColor}22;border:2px solid ${aqiColor};display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;color:${aqiColor};font-family:-apple-system,sans-serif;`,
        `AQI ${aqi} - ${reading.city || 'Station'}`,
        { type: 'aqi', title: `AQI ${aqi}`, detail: `${reading.parameter || 'PM2.5'}: ${reading.value || aqi} ${reading.unit || 'µg/m³'}, ${reading.city || 'Air Quality Station'}`, level: aqiLevel, source: 'Open-Meteo', link: "https://open-meteo.com/en/docs/air-quality-api" },
        reading.lon, reading.lat, 'aqi', `${Math.round(aqi)}`
      );
    });

    if (mapLayers.predictions !== false)
    payload.markets.slice(0, 60).forEach((m) => {
      const p = geoKeywordMatch(m.question);
      if (!p) return; // Only show predictions with a real geographic match
      const isJunkGeo = (lat, lon) => Math.abs(lat - IP_GEO_JUNK.lat) < 0.01 && Math.abs(lon - IP_GEO_JUNK.lon) < 0.01;
      if (isJunkGeo(p.lat, p.lon)) return; // Skip NYC-ish placeholder locations
      // Filter: only show if matched city is within ~2 degrees of map center (viewport)
      const cityDist = Math.abs(p.lat - center.lat) + Math.abs(p.lon - center.lon);
      if (cityDist > 4) return;
      const prob = typeof m.probability === 'number' ? m.probability : 0.5;
      const conf = Math.max(prob, 1 - prob);
      const size = conf > 0.9 ? 12 : conf > 0.75 ? 10 : 8;
      addMarker(
        `width:${size}px;height:${size}px;border-radius:50%;background:${prob >= 0.5 ? '#22C55E' : '#F43F5E'};animation:pulse-dot 2.4s infinite;`,
        `${Math.round(prob * 100)}% · ${m.question || 'market'}`,
        { type: 'prediction', title: `${Math.round(prob * 100)}% ${prob >= 0.5 ? 'YES' : 'NO'}`, detail: m.question || 'Prediction market', level: p.label, source: 'Polymarket', link: `https://polymarket.com/event/${m.eventSlug || m.slug}` },
        p.lon, p.lat, 'predictions'
      );
    });

    // New set is fully rendered — now retire the previous markers (no flash).
    staleMarkers.forEach(m => m.remove());
    staleFlights.forEach(entry => entry.marker.remove());
  }, [center.lat, center.lon, payload, streetPlaces, mapLoaded, mapLayers, zoomTick, windowHours]);

  // Moves the planes between polls.
  useEffect(() => {
    let rafId;
    let lastTs = performance.now();

    const tick = (now) => {
      const elapsed = Math.max(0, now - lastTs) / 1000;
      lastTs = now;
      for (const entry of flightMarkersRef.current) {
        if (!(entry.velocity > 0) && !(entry.blend > 0)) continue;
        step(entry, elapsed);
        entry.marker.setLngLat([entry.lon, entry.lat]);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Heatmap layer -- density visualization of all events/incidents
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapLoaded) return;

    const features = [];
    const addPoint = (lat, lon, weight = 1) => {
      if (lat == null || lon == null) return;
      features.push({ type: 'Feature', properties: { weight }, geometry: { type: 'Point', coordinates: [lon, lat] } });
    };

    payload.incidents.forEach(i => addPoint(i.lat, i.lon, 0.6));
    payload.trafficIncidents.filter(i => i.status !== 'resolved').forEach(i => addPoint(i.position?.lat, i.position?.lon, 0.5));
    payload.earthquakes.forEach(e => addPoint(e.lat, e.lon, Math.min((e.mag || 1) / 5, 1)));
    payload.events.forEach(ev => {
      const kw = geoKeywordMatch(ev.title);
      if (kw) addPoint(kw.lat, kw.lon, 0.4);
    });
    payload.newsArticles.forEach(a => {
      if (a.lat != null) addPoint(a.lat, a.lon, 0.3);
      else { const kw = geoKeywordMatch(a.title); if (kw) addPoint(kw.lat, kw.lon, 0.3); }
    });
    payload.crimeIncidents.forEach(c => { const p = extractCoords(c); if (p) addPoint(p.lat, p.lon, 0.7); });
    payload.localEvents.forEach(e => { const p = extractCoords(e); if (p) addPoint(p.lat, p.lon, 0.4); });
    payload.weatherAlerts.forEach(w => addPoint(w.lat, w.lon, 0.8));
    payload.wildfires.forEach(f => addPoint(f.lat, f.lon, 0.9));
    payload.flights.forEach(f => addPoint(f.lat, f.lon, 0.2));
    payload.emergencyIncidents.forEach(e => addPoint(e.lat, e.lng, 0.8));
    payload.aqiReadings.forEach(r => {
      const aqi = r.aqi || r.value || 0;
      addPoint(r.lat, r.lon, Math.min(aqi / 150, 1));
    });

    const geojson = { type: 'FeatureCollection', features };

    try {
      if (map.getSource('heatmap-source')) {
        map.getSource('heatmap-source').setData(geojson);
      } else {
        map.addSource('heatmap-source', { type: 'geojson', data: geojson });
        map.addLayer({
          id: 'heatmap-layer',
          type: 'heatmap',
          source: 'heatmap-source',
          paint: {
            'heatmap-weight': ['get', 'weight'],
            // Softer than before: at city zoom it was one opaque red blob hiding the streets.
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 0.6, 10, 1, 14, 2],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 10, 8, 24, 12, 40, 15, 60],
            'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.45, 15, 0.3],
            'heatmap-color': [
              'interpolate', ['linear'], ['heatmap-density'],
              0,    'rgba(0,0,0,0)',
              0.08, 'rgba(34,211,238,0.12)',
              0.2,  'rgba(34,211,238,0.28)',
              0.35, 'rgba(59,130,246,0.42)',
              0.5,  'rgba(99,102,241,0.55)',
              0.65, 'rgba(245,158,11,0.65)',
              0.8,  'rgba(239,68,68,0.75)',
              0.92, 'rgba(220,38,38,0.85)',
              1,    'rgba(185,28,28,0.95)',
            ],
          },
        });
      }
    } catch {}

    return undefined;
  }, [payload, mapLoaded]);

  // Rain radar: RainViewer's last two hours (13 frames, 10 minutes apart) as one raster layer each, played as a loop
  // by switching which layer is visible. Free tiles stop at zoom 7; MapLibre stretches them past it.
  const [rainFrames, setRainFrames] = useState([]);
  const [rainTick, setRainTick] = useState(0);
  useVisibilityPolling(async () => {
    if (!mapLayers?.rain) return;
    try {
      const j = await (await fetch('https://api.rainviewer.com/public/weather-maps.json')).json();
      const past = j?.radar?.past || [];
      if (past.length) setRainFrames(past.map((f) => ({ url: `${j.host}${f.path}`, time: f.time })));
    } catch { /* radar is optional */ }
  }, 10 * 60_000, [mapLayers?.rain]);
  useVisibilityPolling(() => { if (mapLayers?.rain) setRainTick((n) => n + 1); }, 700, [mapLayers?.rain]);
  // Hold on the newest frame for three beats before the loop restarts.
  const rainIndex = rainFrames.length ? Math.min(rainTick % (rainFrames.length + 3), rainFrames.length - 1) : -1;
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const sync = () => {
      try {
        for (const l of map.getStyle().layers.filter((l) => l.id.startsWith('rain-'))) map.removeLayer(l.id);
        for (const id of Object.keys(map.getStyle().sources).filter((id) => id.startsWith('rain-'))) map.removeSource(id);
        if (!mapLayers?.rain) return;
        // Under the first label layer so place names stay readable.
        const below = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
        rainFrames.forEach((f, i) => {
          map.addSource(`rain-src-${i}`, { type: 'raster', tiles: [`${f.url}/256/{z}/{x}/{y}/2/1_1.png`], tileSize: 256, maxzoom: 7, attribution: 'RainViewer' });
          map.addLayer({ id: `rain-${i}`, type: 'raster', source: `rain-src-${i}`, paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 200 } } }, below);
        });
      } catch { /* style still loading; style.load runs sync again */ }
    };
    sync();
    map.on('style.load', sync);
    return () => map.off('style.load', sync);
  }, [mapLayers?.rain, rainFrames, mapLoaded]);
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    rainFrames.forEach((_, i) => {
      try { if (map.getLayer(`rain-${i}`)) map.setPaintProperty(`rain-${i}`, 'raster-opacity', i === rainIndex ? 0.6 : 0); } catch { /* layer gone */ }
    });
  }, [rainIndex, rainFrames]);

  // Warning areas: each alert's polygon shaded in its risk colour (Environment Canada and NWS send shapes).
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const sync = () => {
      try {
        const features = mapLayers?.weather === false ? [] : payload.weatherAlerts.filter((a) => a.geometry)
          .map((a) => ({ type: 'Feature', geometry: a.geometry, properties: { fill: ALERT_FILL[a.colour] || ALERT_FILL.yellow } }));
        const data = { type: 'FeatureCollection', features };
        if (map.getSource('alert-areas')) { map.getSource('alert-areas').setData(data); return; }
        map.addSource('alert-areas', { type: 'geojson', data });
        const below = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
        map.addLayer({ id: 'alert-areas-fill', type: 'fill', source: 'alert-areas', paint: { 'fill-color': ['get', 'fill'], 'fill-opacity': 0.18 } }, below);
        map.addLayer({ id: 'alert-areas-line', type: 'line', source: 'alert-areas', paint: { 'line-color': ['get', 'fill'], 'line-width': 1.5, 'line-opacity': 0.7 } }, below);
      } catch { /* style still loading; style.load runs sync again */ }
    };
    sync();
    map.on('style.load', sync);
    return () => map.off('style.load', sync);
  }, [payload.weatherAlerts, mapLayers?.weather, mapLoaded]);

  // Storm forecast cones and tracks, same layer pattern as the warning areas above.
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const sync = () => {
      try {
        const storms = mapLayers?.storms === false ? [] : (payload.storms || []);
        const data = { type: 'FeatureCollection', features: [
          ...storms.filter((st) => st.cone).map((st) => ({ type: 'Feature', geometry: st.cone, properties: { part: 'cone' } })),
          ...storms.filter((st) => st.track?.length > 1).map((st) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: st.track }, properties: { part: 'track' } })),
        ] };
        if (map.getSource('storm-shapes')) { map.getSource('storm-shapes').setData(data); return; }
        map.addSource('storm-shapes', { type: 'geojson', data });
        const below = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
        map.addLayer({ id: 'storm-cone', type: 'fill', source: 'storm-shapes', filter: ['==', ['get', 'part'], 'cone'], paint: { 'fill-color': '#f97316', 'fill-opacity': 0.15 } }, below);
        map.addLayer({ id: 'storm-cone-line', type: 'line', source: 'storm-shapes', filter: ['==', ['get', 'part'], 'cone'], paint: { 'line-color': '#f97316', 'line-width': 1.5, 'line-opacity': 0.8 } }, below);
        map.addLayer({ id: 'storm-track', type: 'line', source: 'storm-shapes', filter: ['==', ['get', 'part'], 'track'], paint: { 'line-color': '#ef4444', 'line-width': 2, 'line-dasharray': [2, 1.5] } }, below);
      } catch { /* style still loading; style.load runs sync again */ }
    };
    sync();
    map.on('style.load', sync);
    return () => map.off('style.load', sync);
  }, [payload.storms, mapLayers?.storms, mapLoaded]);

  // Toggle heatmap visibility
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    try {
      if (map.getLayer('heatmap-layer')) {
        map.setLayoutProperty('heatmap-layer', 'visibility', mapLayers?.heatmap ? 'visible' : 'none');
      }
    } catch {}
  }, [mapLayers?.heatmap]);

  // Toggle marker visibility when layers change (no teardown/recreate)
  useEffect(() => {
    for (const marker of markersRef.current) {
      const el = marker.getElement();
      const type = el?._layerType;
      if (!type) continue;
      el.style.display = mapLayers?.[type] === false ? 'none' : '';
    }
    for (const entry of flightMarkersRef.current) {
      entry.el.style.display = mapLayers?.flights === false || mapLayers?.[flightKey(entry.flight?.kind)] === false ? 'none' : '';
    }
  }, [mapLayers]);

  const listedPlaces = (placesSection === 'places' ? places : payload.localEvents
    .filter(event => event.kind === 'event' && event.source !== 'news_rss' && Number.isFinite(event.lat) && Number.isFinite(event.lng ?? event.lon))
    .map((event, index) => ({ id: `${event.source}-${index}-${event.title}`, title: event.title, category: 'Event', lat: event.lat, lon: event.lng ?? event.lon })))
    .filter(place => `${place.title} ${place.category}`.toLowerCase().includes(placesQuery.toLowerCase()))
    .map(place => ({ ...place, km: placesCenter ? km(placesCenter, place) : null }))
    .sort((a, b) => (a.km ?? 0) - (b.km ?? 0));

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%', height: '100%', '--map-sub': P.sub, '--map-link': P.link, '--map-open': P.open, '--map-closed': P.closed }}>
      <style>{`
        @keyframes pulse-blue { 0%{opacity:1} 50%{opacity:0.45} 100%{opacity:1} }
        @keyframes pulse-amber { 0%{opacity:1} 50%{opacity:0.45} 100%{opacity:1} }
        @keyframes pulse-red { 0%{opacity:1} 50%{opacity:0.45} 100%{opacity:1} }
        @keyframes pulse-dot { 0%{opacity:1} 50%{opacity:0.45} 100%{opacity:1} }
        .epiphany-map-popup .maplibregl-popup-content { background:${P.solid}; color:${P.ink}; border:1px solid ${P.line}; border-radius:20px; padding:12px 16px; font:13px/18px ${SYSTEM_FONT}; box-shadow:${P.shadow}; }
        .epiphany-map-popup[class*="anchor-bottom"] .maplibregl-popup-tip { border-top-color:${P.solid}; }
        .epiphany-map-popup[class*="anchor-top"] .maplibregl-popup-tip { border-bottom-color:${P.solid}; }
        .epiphany-map-popup.maplibregl-popup-anchor-left .maplibregl-popup-tip { border-right-color:${P.solid}; }
        .epiphany-map-popup.maplibregl-popup-anchor-right .maplibregl-popup-tip { border-left-color:${P.solid}; }
        .epiphany-map-popup .maplibregl-popup-close-button { top:4px; right:4px; width:32px; height:32px; border-radius:16px; color:${P.sub}; font-size:16px; }
        .maplibregl-ctrl.maplibregl-ctrl-group { background:${P.panel}; border:1px solid ${P.line}; border-radius:24px; box-shadow:none; backdrop-filter:blur(12px); }
        .maplibregl-ctrl-group button { width:48px; height:48px; }
        .maplibregl-ctrl-group button:first-child { border-radius:24px 24px 0 0; }
        .maplibregl-ctrl-group button:last-child { border-radius:0 0 24px 24px; }
        .maplibregl-ctrl-group button + button { border-top:1px solid ${P.line}; }
        .maplibregl-ctrl-attrib.maplibregl-compact { background:${P.panel}; color:${P.sub}; }
        .maplibregl-ctrl-attrib a { color:${P.sub}; }
        .maplibregl-ctrl-attrib-button { background-color: transparent; }
        ${dark ? '.maplibregl-ctrl-group .maplibregl-ctrl-icon, .maplibregl-ctrl-attrib-button { filter: invert(1); }' : '.maplibregl-canvas { filter: brightness(0.88) saturate(1.4) contrast(1.06); }'}
      `}</style>
      <div
        ref={mapRef}
        style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', pointerEvents: 'auto' }}
      />
      {chrome && (
        <div style={{ position: 'absolute', left: 0, top: 0, right: 0, zIndex: 2, padding: '14px 14px', display: 'flex', flexDirection: 'column', gap: 12, pointerEvents: 'none' }}>
          <form className="epiphany-map-search" onSubmit={handleSearch} style={{ display: 'flex', gap: 8, pointerEvents: 'auto' }}>
            <input
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                // Picking a suggestion flies straight there instead of waiting for Enter.
                if (suggestions.some(s => s.display_name === e.target.value)) e.target.form.requestSubmit();
              }}
              onKeyDown={e => { if (e.key === 'Escape') { setSearch(''); e.currentTarget.blur(); } }}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              placeholder="Search here"
              aria-label="Search map location"
              list="epiphany-map-search-options"
              autoComplete="off"
              style={{ flex: 1, height: 48, padding: '0 16px', border: `1px solid ${searchError ? '#ff5a52' : P.line}`, borderRadius: 24, background: P.panel, color: P.ink, font: `14px ${SYSTEM_FONT}`, outline: 'none', backdropFilter: 'blur(12px)', transition: 'border-color 0.2s' }}
            />
            <datalist id="epiphany-map-search-options">
              {suggestions.map((s) => <option key={s.place_id} value={s.display_name} />)}
            </datalist>
            <button type="submit" aria-label="Go" style={{ height: 48, width: 48, border: `1px solid ${P.line}`, borderRadius: 24, background: P.panel, color: P.sub, font: `700 16px ${SYSTEM_FONT}`, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>→</button>
          </form>
          {searchFocused && !search && (
            <div role="group" aria-label="Big cities" style={{ display: 'flex', gap: 8, overflowX: 'auto', pointerEvents: 'auto', scrollbarWidth: 'none' }}>
              {BIG_CITIES.map((city) => (
                // mousedown comes before the input's blur, which would take this row away before a click lands.
                <button key={city.label} type="button"
                  onMouseDown={(e) => { e.preventDefault(); mapInstanceRef.current?.flyTo({ center: [city.lon, city.lat], zoom: 11, duration: 900 }); document.activeElement?.blur(); }}
                  style={{ height: 48, padding: '0 16px', border: `1px solid ${P.line}`, borderRadius: 24, background: P.panel, color: P.ink, font: `13px ${SYSTEM_FONT}`, cursor: 'pointer', whiteSpace: 'nowrap', backdropFilter: 'blur(12px)', flexShrink: 0 }}>
                  {city.label}
                </button>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', scrollBehavior: 'smooth', pointerEvents: 'auto', paddingBottom: 4, scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
            <button
              onClick={() => setShowFilter((v) => !v)}
              aria-expanded={showFilter}
              aria-label="Map filter"
              style={{ height: 48, padding: '0 16px', border: `1px solid ${P.line}`, borderRadius: 24, background: showFilter ? P.active : P.panel, color: windowHours ? P.link : P.ink, font: `600 13px ${SYSTEM_FONT}`, cursor: 'pointer', whiteSpace: 'nowrap', backdropFilter: 'blur(12px)', flexShrink: 0 }}
            >
              {windowHours ? `${windowHours}h` : 'Filter'}
            </button>
            {/* ponytail: naive text match against place title/category (see CATEGORY_TERMS),
                not a true tag filter — upgrade if /api/places exposes raw OSM tags */}
            {Object.entries(CATEGORY_TERMS).map(([cat, term]) => (
              <button
                key={cat}
                onClick={() => {
                  setPlacesQuery(term);
                  setShowPlaces(true);
                  if (!places.length) loadPlaces();
                }}
                style={{
                  height: 48,
                  padding: '0 16px',
                  border: `1px solid ${P.line}`,
                  borderRadius: 24,
                  background: showPlaces && placesQuery === term ? P.active : P.panel,
                  color: P.ink,
                  font: `13px ${SYSTEM_FONT}`,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  backdropFilter: 'blur(12px)',
                  transition: 'all 0.2s',
                  flexShrink: 0,
                }}
              >
                {CATEGORY_EMOJI[cat]} {cat}
              </button>
            ))}
          </div>
          {showFilter && (
            <div role="dialog" aria-label="Map filter" style={{ pointerEvents: 'auto', alignSelf: 'flex-start', marginTop: 4, padding: 12, borderRadius: 20, border: `1px solid ${P.line}`, background: P.panel, color: P.ink, font: `13px ${SYSTEM_FONT}`, backdropFilter: 'blur(20px)', minWidth: 200, display: 'grid', gap: 4 }}>
              {WINDOW_CHOICES.map(([hours, text]) => (
                <label key={hours} style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 28, cursor: 'pointer' }}>
                  <input type="radio" name="map-window" checked={windowHours === hours}
                    onChange={() => { setWindowHours(hours); try { localStorage.setItem('mapWindowHours', String(hours)); } catch { /* private mode */ } }} />
                  {text}
                </label>
              ))}
              <div style={{ fontSize: 11, color: P.sub, margin: '6px 0 2px' }}>Saved places</div>
              {savedPlaces.map((sp) => {
                const n = nearbyCount(sp, [...payload.incidents, ...payload.crimeIncidents, ...payload.trafficIncidents.filter((t) => t.status !== 'resolved').map((t) => t.position || {})]);
                return (
                  <div key={sp.id} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28 }}>
                    <button type="button" onClick={() => doFlyTo({ center: [sp.lon, sp.lat], zoom: 14 })} style={{ flex: 1, textAlign: 'left', background: 'none', border: 0, color: P.ink, font: 'inherit', cursor: 'pointer', padding: 0 }}>
                      {sp.name} <span style={{ color: P.sub }}>· {n ? `${n} nearby` : 'quiet'}</span>
                    </button>
                    <button type="button" aria-label={`Remove ${sp.name}`} onClick={() => storeSaved(savedPlaces.filter((x) => x.id !== sp.id))} style={{ background: 'none', border: 0, color: P.sub, cursor: 'pointer', font: 'inherit' }}>×</button>
                  </div>
                );
              })}
              <button type="button" onClick={() => storeSaved([...savedPlaces, { id: Date.now(), name: search.trim() || `Spot ${savedPlaces.length + 1}`, lat: center.lat, lon: center.lon }])}
                style={{ marginTop: 4, height: 48, borderRadius: 24, border: `1px solid ${P.line}`, background: 'transparent', color: P.ink, font: 'inherit', cursor: 'pointer' }}>
                Save the map centre
              </button>
            </div>
          )}
          <style>{`::-webkit-scrollbar { display: none; }`}</style>
        </div>
      )}
      {chrome && (<button
        onClick={() => {
          if (isLocating) return;
          // If we already have a fix, jump there immediately for instant
          // feedback, then kick off a fresh lookup in the background to
          // re-sync in case the user has moved.
          if (geoState === 'granted' && userPosition) {
            mapInstanceRef.current?.flyTo({ center: [userPosition.lon, userPosition.lat], zoom: GEO_DETAIL_ZOOM, offset: [0, 120], duration: 900 });
          } else {
            setLocLabel('Locating…');
          }
          requestLocation();
        }}
        disabled={isLocating}
        aria-label="Recenter to my location"
        title="Recenter to my location"
        style={{ position: 'absolute', right: 14, top: 136, zIndex: 2, width: 48, height: 48, border: `1px solid ${P.line}`, borderRadius: 9999, background: P.panel, color: P.link, font: '700 15px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: isLocating ? 'wait' : 'pointer', opacity: isLocating ? 0.55 : 1, animation: isLocating ? 'pulse-red 0.9s ease-in-out infinite' : 'none' }}
      >
        ⌖
      </button>)}
      {chrome && (<button
        onClick={() => { setShowPlaces(value => !value); if (!showPlaces) loadPlaces(); }}
        aria-label="Browse nearby places"
        style={{ position: 'absolute', right: 14, top: 192, zIndex: 3, minHeight: 48, padding: '0 16px', border: `1px solid ${P.line}`, borderRadius: 24, background: P.panel, color: P.ink, font: `12px ${SYSTEM_FONT}`, cursor: 'pointer' }}
      >Places</button>)}
      {chrome && showPlaces && (
        <section aria-label="Nearby places" style={{ position: 'absolute', top: 136, right: 14, bottom: 14, zIndex: 3, width: 'min(350px, calc(100% - 28px))', background: P.solid, border: `1px solid ${P.line}`, borderRadius: 20, color: P.ink, display: 'flex', flexDirection: 'column', fontFamily: SYSTEM_FONT, boxShadow: P.shadow }}>
          <div style={{ padding: 12, borderBottom: `1px solid ${P.line}` }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <strong>Places near map center</strong>
              <span style={{ display: 'flex', gap: 10 }}>
                <button onClick={loadPlaces} disabled={placesLoading} style={{ background: 'none', border: 0, color: P.link, cursor: 'pointer' }}>Refresh</button>
                <button onClick={() => setShowPlaces(false)} style={{ background: 'none', border: 0, color: P.link, cursor: 'pointer' }}>Close</button>
              </span>
            </div>
            <div style={{ fontSize: 11, color: P.sub, marginTop: 3 }}>{placesSection === 'places' ? 'OpenStreetMap · about 6 km · mapped places only' : 'Connected event feeds · verified map locations only'}</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 9 }}>
              {['places', 'events'].map(section => <button key={section} onClick={() => setPlacesSection(section)} style={{ flex: 1, padding: 6, border: `1px solid ${P.line}`, borderRadius: 999, background: placesSection === section ? P.active : 'transparent', color: P.ink, cursor: 'pointer' }}>{section === 'places' ? 'Places' : 'Events'}</button>)}
            </div>
            <input value={placesQuery} onChange={event => setPlacesQuery(event.target.value)} placeholder="Find a place or category" aria-label="Filter places" style={{ width: '100%', boxSizing: 'border-box', marginTop: 10, padding: '8px 12px', borderRadius: 999, border: `1px solid ${P.line}`, background: P.input, color: P.ink }} />
          </div>
          {placesLoading && <div style={{ padding: 14 }}>Loading places…</div>}
          {placesError && <div role="alert" style={{ padding: 14, color: P.closed }}>{placesError}</div>}
          {!placesLoading && !placesError && <div style={{ overflowY: 'auto', flex: 1 }}>
            <div style={{ padding: '9px 12px', fontSize: 11, color: P.sub }}>
              {listedPlaces.length} {placesSection === 'places' ? 'places' : 'geolocated events'}
              {placesCenter && ` near ${placesCenter.lat.toFixed(2)}, ${placesCenter.lon.toFixed(2)}`}
            </div>
            {placesSection === 'events' && listedPlaces.length === 0 && <div style={{ padding: 12, color: P.sub }}>No verified local events from connected feeds.</div>}
            {listedPlaces.map(place => (
              <button key={place.id} onClick={() => {
                const map = mapInstanceRef.current;
                selectedPlaceMarkerRef.current?.remove();
                if (map && maplibreRef.current) {
                  selectedPlaceMarkerRef.current = new maplibreRef.current.Marker({ color: '#60a5fa' })
                    .setLngLat([place.lon, place.lat]).setPopup(new maplibreRef.current.Popup({ closeButton: false, className: 'epiphany-map-popup' }).setText(place.title)).addTo(map);
                  map.flyTo({ center: [place.lon, place.lat], zoom: 16, duration: 600 });
                }
                setShowPlaces(false);
              }} style={{ display: 'block', width: '100%', padding: '9px 12px', textAlign: 'left', border: 0, borderTop: `1px solid ${P.line}`, background: 'none', color: P.ink, cursor: 'pointer' }}>
                <span style={{ display: 'block', fontSize: 13 }}>{place.title}</span>
                <span style={{ color: P.sub, fontSize: 11 }}>{place.category}{place.km != null && ` · ${place.km < 1 ? `${Math.round(place.km * 1000)} m` : `${place.km.toFixed(1)} km`}`}</span>
              </button>
            ))}
          </div>}
        </section>
      )}
      {(() => {
        // A weather warning whose area covers the map's centre, worst first.
        const here = mapLayers.weather !== false ? alertHere(payload.weatherAlerts, center.lon, center.lat) : null;
        return here && (
          <div role="status" style={{ position: 'absolute', top: 136, left: 14, zIndex: 3, pointerEvents: 'none', maxWidth: 'calc(100% - 90px)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: P.panel, backdropFilter: 'blur(8px)', border: `1px solid ${P.line}`, borderRadius: 999, padding: '6px 14px', color: P.ink, fontSize: 12, fontFamily: '-apple-system,BlinkMacSystemFont,system-ui,sans-serif' }}>
              <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, flex: 'none', background: ALERT_FILL[here.colour] || ALERT_FILL.yellow }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{here.event} here{here.area ? ` · ${here.area}` : ''}</span>
            </div>
          </div>
        );
      })()}
      {mapLayers.rain && rainIndex >= 0 && (
        <div style={{ position: 'absolute', bottom: chrome ? 116 : 82, left: chrome ? 70 : 12 /* beside the zoom buttons, above the map credit on a phone */, zIndex: 3, pointerEvents: 'none' }}>
          <div style={{ background: P.panel, backdropFilter: 'blur(8px)', border: `1px solid ${P.line}`, borderRadius: 999, padding: '5px 12px', color: P.ink, fontSize: 11, fontFamily: '-apple-system,BlinkMacSystemFont,system-ui,sans-serif', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
            Radar {new Date(rainFrames[rainIndex].time * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}{rainIndex === rainFrames.length - 1 ? ' · latest' : ''}
          </div>
        </div>
      )}
      {mapLayers.flights !== false && payload.noFlights && (
        <div style={{ position: 'absolute', top: 68, left: '50%', transform: 'translateX(-50%)', zIndex: 3, pointerEvents: 'none' }}>
          <div style={{ background: P.panel, backdropFilter: 'blur(8px)', border: `1px solid ${P.line}`, borderRadius: 999, padding: '5px 12px', color: P.sub, fontSize: 11, fontFamily: '-apple-system,BlinkMacSystemFont,system-ui,sans-serif', whiteSpace: 'nowrap', letterSpacing: '0.04em' }}>
            No flights overhead
          </div>
        </div>
      )}

      {mapError && (
        <div style={{ position: 'absolute', inset: 0, zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', background: P.panel, backdropFilter: 'blur(8px)' }}>
          <div style={{ textAlign: 'center', color: P.ink, fontFamily: '-apple-system,BlinkMacSystemFont,system-ui,sans-serif' }}>
            <div style={{ fontSize: 13, color: P.sub, marginBottom: 12 }}>Map failed to load</div>
            <button
              onClick={() => { setMapError(false); setRetryKey(k => k + 1); }}
              style={{ height: 48, padding: '0 20px', borderRadius: 24, border: `1px solid ${P.line}`, background: P.input, color: P.ink, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}
            >Retry</button>
          </div>
        </div>
      )}

    </div>
  );
}

export default memo(LiveMapBackdrop);
