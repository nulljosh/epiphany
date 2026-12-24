import { describe, expect, it } from 'vitest';
import { eventReach } from '../src/utils/mapFit';

describe('eventReach', () => {
  const home = { lat: 49, lon: -122 };
  const east = (d) => ({ lat: 49, lon: -122 + d });

  it('reaches the nearest few, not all of them', () => {
    expect(eventReach(home, [east(0.5), east(0.1), east(-0.2)], 2)).toBeCloseTo(0.2);
  });
  it('shows what there is when there are fewer than wanted', () => {
    expect(eventReach(home, [east(0.1), { lat: 49.3, lon: -122 }], 8)).toBeCloseTo(0.3);
  });
  it('ignores events too far away to be local', () => {
    expect(eventReach(home, [east(0.1), east(5)], 8)).toBeCloseTo(0.1);
    expect(eventReach(home, [east(5)], 8)).toBeNull();
    expect(eventReach(home, [], 8)).toBeNull();
  });
});
