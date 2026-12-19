import { describe, it, expect } from 'vitest';
import { advance, currentFix, retarget, step } from './flightMotion';

const km = (a, b) => Math.hypot((a.lat - b.lat) * 111.32, (a.lon - b.lon) * 111.32 * Math.cos((a.lat * Math.PI) / 180));
const start = { lat: 49, lon: -123 };

describe('plane motion', () => {
  it('flies at its real speed: 360 knots is 666.72 km in an hour', () => {
    expect(km(start, advance(start, 360, 0, 3600))).toBeCloseTo(666.72, 1);
    expect(km(start, advance(start, 360, 90, 60))).toBeCloseTo(11.112, 2);
  });

  it('holds still without a speed or a heading', () => {
    expect(advance(start, 0, 90, 60)).toEqual(start);
    expect(advance(start, 250, null, 60)).toEqual(start);
  });

  it('never goes backwards when the next fix arrives on track', () => {
    const entry = { ...start, velocity: 250, heading: 0, blend: 0 };
    for (let i = 0; i < 120 * 60; i++) step(entry, 1 / 60);
    // Two minutes later the server sends where the plane really is, already 45 seconds old.
    retarget(entry, { ...advance(start, 250, 0, 75), velocity: 250, heading: 0 }, 45);
    for (let i = 0; i < 600; i++) { const was = entry.lat; step(entry, 1 / 60); expect(entry.lat).toBeGreaterThan(was); }
    expect(km(entry, advance(start, 250, 0, 130))).toBeLessThan(0.01);
  });

  it('eases over to a new track in eight seconds, with no jump', () => {
    const entry = { ...start, velocity: 250, heading: 0, blend: 0 };
    const fix = { lat: 49.01, lon: -123.01, velocity: 250, heading: 90 };
    retarget(entry, fix, 0);
    for (let i = 0; i < 8 * 60 + 1; i++) { const was = { ...entry }; step(entry, 1 / 60); expect(km(was, entry)).toBeLessThan(0.1); }
    expect(km(entry, currentFix(fix, 8))).toBeLessThan(0.02);
  });
});
