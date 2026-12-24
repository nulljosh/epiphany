// Server side of the alerts the phone shows with the screen locked. The rules match Shared/HazardAndBillAlerts.swift,
// so a server push and an on-device alert agree. Pure functions only: nothing here sends a push, which needs an APNs key.

const HOUR = 3600 * 1000;
const QUAKE_WINDOW_MS = 12 * HOUR; // M4+ quakes from the last 12 hours
const MIN_MAGNITUDE = 4;
const FIRE_KM = 50; // the closest wildfire within 50 km
const SEVERE = new Set(['severe', 'extreme']);

export function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Hazards near one place: M4+ quakes in the last 12 hours, severe or extreme weather, and the closest
 * wildfire within 50 km. Each has a stable id, so a sender can skip a hazard it has already pushed.
 */
export function hazardsFor({ quakes = [], weather = [], fires = [], lat, lon, now = Date.now() }) {
  const out = [];
  for (const q of quakes) {
    if (!(q.mag >= MIN_MAGNITUDE) || !(now - q.time < QUAKE_WINDOW_MS)) continue;
    // USGS revises time and place after the fact, so the id is the ten minute block the quake struck in.
    out.push({ id: `quake-${Math.floor(q.time / 600000)}`, title: `M${q.mag.toFixed(1)} earthquake`, body: q.place || 'Near you' });
  }
  for (const w of weather) {
    if (!w.event || !SEVERE.has(String(w.severity || '').toLowerCase())) continue;
    out.push({ id: `weather-${w.event}`, title: w.event, body: w.headline || 'Severe weather near you' });
  }
  // "l" is NASA's low confidence: often a hot roof or sun glint.
  const distances = fires
    .filter((f) => f.confidence !== 'l')
    .map((f) => distanceKm(lat, lon, f.lat, f.lon))
    .filter(Number.isFinite);
  const closest = distances.length ? Math.min(...distances) : null;
  if (closest !== null && closest <= FIRE_KM) {
    out.push({ id: 'wildfire', title: 'Wildfire nearby', body: `About ${Math.max(1, Math.round(closest))} km away.` });
  }
  return out;
}

const money = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The reminder for a bill due on `due` (YYYY-MM-DD): 9am the day before, on the user's clock.
 * `utcOffsetMin` is the user's offset from UTC in minutes (Pacific is -480). Null when that moment has passed.
 */
export function billReminder({ name, amount, due }, now = Date.now(), utcOffsetMin = 0) {
  const [y, m, d] = String(due || '').split('-').map(Number);
  if (![y, m, d].every(Number.isFinite)) return null;
  const at = Date.UTC(y, m - 1, d - 1, 9) - utcOffsetMin * 60000;
  if (!(at > now)) return null;
  // Dates and amounts come from past statements, so say "about".
  return { id: `bill-${name}-${due}`, title: `${name} is due tomorrow`, body: `About ${money(amount)}.`, at };
}

/** The APNs payload for one hazard or reminder. Sending it waits on the APNs key. */
export function toPushPayload({ title, body }) {
  return { aps: { alert: { title, body }, sound: 'default' } };
}
