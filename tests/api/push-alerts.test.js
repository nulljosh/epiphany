import { describe, expect, it } from 'vitest';
import { hazardsFor, billReminder, toPushPayload, distanceKm } from '../../server/api/_push-alerts.js';

const now = Date.UTC(2026, 11, 24, 12);
const here = { lat: 49.28, lon: -123.12 };

describe('hazardsFor', () => {
  it('fires an M4+ quake from the last 12 hours, and no smaller or older one', () => {
    const quakes = [
      { mag: 4.2, place: '10 km NE of Duncan', time: now - 2 * 3600 * 1000 },
      { mag: 3.9, place: 'Offshore', time: now - 60 * 1000 },
      { mag: 5.0, place: 'Old', time: now - 13 * 3600 * 1000 },
    ];
    const out = hazardsFor({ quakes, now, ...here });
    expect(out.map((h) => h.title)).toEqual(['M4.2 earthquake']);
    expect(out[0].body).toBe('10 km NE of Duncan');
  });

  it('fires severe and extreme weather only', () => {
    const weather = [
      { event: 'Wind warning', severity: 'Severe', headline: 'Gusts to 90 km/h' },
      { event: 'Tornado', severity: 'Extreme' },
      { event: 'Fog', severity: 'Moderate', headline: 'Fog patches' },
    ];
    const out = hazardsFor({ weather, now, ...here });
    expect(out.map((h) => h.title)).toEqual(['Wind warning', 'Tornado']);
    expect(out[1].body).toBe('Severe weather near you');
  });

  it('fires the closest wildfire within 50 km, ignoring low confidence hotspots', () => {
    const fires = [
      { lat: here.lat + 0.05, lon: here.lon, confidence: 'l' },
      { lat: here.lat + 0.2, lon: here.lon, confidence: null },
    ];
    const out = hazardsFor({ fires, now, ...here });
    expect(out).toEqual([{ id: 'wildfire', title: 'Wildfire nearby', body: 'About 22 km away.' }]);
  });

  it('does not fire a wildfire farther than 50 km', () => {
    expect(hazardsFor({ fires: [{ lat: here.lat + 1, lon: here.lon, confidence: 'h' }], now, ...here })).toEqual([]);
  });

  it('returns nothing when there is no hazard', () => {
    expect(hazardsFor({ now, ...here })).toEqual([]);
  });
});

describe('billReminder', () => {
  const rent = { name: 'Rent', amount: 1500, due: '2026-12-30' };

  it('is 9am the day before, on the clock of the user', () => {
    expect(billReminder(rent, now, 0)).toMatchObject({ title: 'Rent is due tomorrow', body: 'About $1,500.00.', at: Date.UTC(2026, 11, 29, 9) });
    // Pacific time is UTC minus 8 hours, so 9am there is 17:00 UTC.
    expect(billReminder(rent, now, -480).at).toBe(Date.UTC(2026, 11, 29, 17));
  });

  it('returns null once the reminder time has passed', () => {
    expect(billReminder(rent, Date.UTC(2026, 11, 29, 10), 0)).toBeNull();
  });

  it('returns null for a bad due date', () => {
    expect(billReminder({ name: 'Gym', amount: 10, due: 'soon' }, now)).toBeNull();
  });
});

describe('toPushPayload and distanceKm', () => {
  it('builds an APNs alert payload', () => {
    expect(toPushPayload({ title: 'Wildfire nearby', body: 'About 22 km away.' })).toEqual({
      aps: { alert: { title: 'Wildfire nearby', body: 'About 22 km away.' }, sound: 'default' },
    });
  });

  it('measures about 111 km per degree of latitude', () => {
    expect(distanceKm(0, 0, 1, 0)).toBeCloseTo(111.2, 0);
  });
});
