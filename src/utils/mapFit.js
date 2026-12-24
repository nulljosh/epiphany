// How far the map has to reach from `home`, in degrees each way, to show the nearest `want` events.
// Anything past `max` is ignored, so one distant quake can't zoom the map out to the whole province.
// null when nothing is close enough. Same rule as regionShowingEvents in Shared/MapClustering.swift.
export function eventReach(home, coords, want = 8, max = 0.8) {
  const near = coords
    .map((c) => Math.max(Math.abs(c.lat - home.lat), Math.abs(c.lon - home.lon)))
    .filter((d) => d <= max)
    .sort((a, b) => a - b);
  return near.length ? near[Math.min(want, near.length) - 1] : null;
}
