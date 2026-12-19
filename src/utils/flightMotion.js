// Where a plane is between fixes: straight on at its last speed and heading.
// 1 knot is 1.852 km/h and a degree of latitude is 111.32 km.
const DEG_PER_KNOT_SECOND = 1.852 / 111.32 / 3600;
const BLEND_SECONDS = 8;

export function advance({ lat, lon }, velocity, heading, seconds) {
  if (!(velocity > 0) || heading == null) return { lat, lon };   // no heading: hold still rather than guess north
  const deg = velocity * DEG_PER_KNOT_SECOND * seconds, rad = (heading * Math.PI) / 180;
  return { lat: lat + deg * Math.cos(rad), lon: lon + (deg * Math.sin(rad)) / (Math.cos((lat * Math.PI) / 180) || 1) };
}

/** A fix is old by the time it is drawn, so start the plane where it has got to since. */
export const currentFix = (flight, ageSeconds) => advance(flight, flight.velocity, flight.heading, Math.max(0, ageSeconds));

/** A new fix for a plane already on the map: it eases over to the new track instead of jumping. */
export function retarget(entry, flight, ageSeconds) {
  const { lat, lon } = currentFix(flight, ageSeconds);
  Object.assign(entry, { velocity: flight.velocity, heading: flight.heading, targetLat: lat, targetLon: lon, blend: BLEND_SECONDS });
}

/** Moves a plane by `seconds`, along its heading and over to its latest fix. */
export function step(entry, seconds) {
  Object.assign(entry, advance(entry, entry.velocity, entry.heading, seconds));
  if (!(entry.blend > 0)) return;
  const target = advance({ lat: entry.targetLat, lon: entry.targetLon }, entry.velocity, entry.heading, seconds);
  entry.targetLat = target.lat; entry.targetLon = target.lon;
  const share = Math.min(1, seconds / entry.blend);
  entry.lat += (target.lat - entry.lat) * share;
  entry.lon += (target.lon - entry.lon) * share;
  entry.blend = Math.max(0, entry.blend - seconds);
}
