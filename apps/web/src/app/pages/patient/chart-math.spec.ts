import { firstBreach, nearestIndex, niceTicks, pointsFromBuckets, stats, timeTicks, type ChartPoint } from './chart-math';

const point = (t: number, value: number): ChartPoint => ({ t, value, min: value, max: value });

describe('chart math', () => {
  it('picks round ticks', () => {
    expect(niceTicks(84, 99)).toEqual([85, 90, 95]);
    expect(niceTicks(35.2, 37.9)).toEqual([36, 37]);
    expect(niceTicks(36.2, 37.4)).toEqual([36.5, 37]);
  });

  it('aligns time ticks on round values', () => {
    const from = Date.parse('2026-12-17T10:00:07Z');
    const ticks = timeTicks(from, from + 15 * 60_000);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(ticks.every((t) => t % 60_000 === 0)).toBe(true);
  });

  it('turns series buckets into points centred in their bucket, skipping empty ones', () => {
    const points = pointsFromBuckets(
      [
        { bucketStart: '2026-12-17T10:00:00.000Z', count: 10, spo2Min: 95, spo2Avg: 96, spo2Max: 97, temperatureMin: null, temperatureAvg: null, temperatureMax: null },
      ],
      'spo2',
      2,
    );
    expect(points).toEqual([{ t: Date.parse('2026-12-17T10:00:01.000Z'), value: 96, min: 95, max: 97 }]);
    expect(pointsFromBuckets([], 'temperature', 2)).toEqual([]);
  });

  it('computes min, mean, max and the time spent beyond the thresholds', () => {
    const points = [point(0, 92), point(1, 89), point(2, 88), point(3, 95)];
    expect(stats(points, [{ parameter: 'spo2', operator: 'lt', value: 90 }], 'spo2')).toEqual({
      min: 88,
      max: 95,
      avg: 91,
      outside: 0.5,
    });
  });

  it('finds when a draft threshold would have been crossed', () => {
    const points = [point(0, 92), point(1, 89), point(2, 87)];
    expect(firstBreach(points, { parameter: 'spo2', operator: 'lt', value: 88 })).toBe(2);
    expect(firstBreach(points, { parameter: 'spo2', operator: 'lt', value: 80 })).toBeNull();
  });

  it('finds the point under the cursor', () => {
    const points = [point(0, 1), point(10, 1), point(20, 1)];
    expect(nearestIndex(points, 14)).toBe(1);
    expect(nearestIndex(points, 16)).toBe(2);
    expect(nearestIndex([], 5)).toBe(-1);
  });
});
