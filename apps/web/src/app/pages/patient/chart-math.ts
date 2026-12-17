import type { Measurement, Parameter, SeriesBucket, Threshold } from '../../core/api.types';
import type { Sample } from '../../core/monitoring.store';

/** One point of a detail chart: average, with the min/max of its time bucket. */
export interface ChartPoint {
  t: number;
  value: number;
  min: number;
  max: number;
}

export type PeriodId = '1m' | '15m' | '1h';

export interface Period {
  id: PeriodId;
  label: string;
  ms: number;
  /** null: raw measurements (5 per second); otherwise bucket size of /series. */
  bucketSeconds: number | null;
  /** How often the server data is reloaded while following live. */
  refreshMs: number;
}

export const PERIODS: readonly Period[] = [
  { id: '1m', label: '1 min', ms: 60_000, bucketSeconds: null, refreshMs: 0 },
  { id: '15m', label: '15 min', ms: 15 * 60_000, bucketSeconds: 2, refreshMs: 4_000 },
  { id: '1h', label: '1 h', ms: 60 * 60_000, bucketSeconds: 10, refreshMs: 10_000 },
];

export function pointsFromSamples(samples: readonly (Sample | Measurement)[], parameter: Parameter): ChartPoint[] {
  const points: ChartPoint[] = [];
  for (const s of samples) {
    const value = s[parameter];
    if (value === null) continue;
    const t = 't' in s ? s.t : Date.parse(s.measuredAt);
    points.push({ t, value, min: value, max: value });
  }
  return points;
}

export function pointsFromBuckets(buckets: readonly SeriesBucket[], parameter: Parameter, bucketSeconds: number): ChartPoint[] {
  const half = (bucketSeconds * 1000) / 2;
  const points: ChartPoint[] = [];
  for (const b of buckets) {
    const avg = parameter === 'spo2' ? b.spo2Avg : b.temperatureAvg;
    const min = parameter === 'spo2' ? b.spo2Min : b.temperatureMin;
    const max = parameter === 'spo2' ? b.spo2Max : b.temperatureMax;
    if (avg === null || min === null || max === null) continue;
    points.push({ t: Date.parse(b.bucketStart) + half, value: avg, min, max });
  }
  return points;
}

/** Round tick values covering [min, max]: steps of 1, 2 or 5 × 10^n. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? power * 10;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return ticks;
}

/** Time ticks aligned on round minutes / seconds, for a window of `span` ms. */
export function timeTicks(from: number, to: number): number[] {
  const span = to - from;
  const steps = [10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000];
  const step = steps.find((s) => span / s <= 6) ?? 1_800_000;
  const ticks: number[] = [];
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) ticks.push(t);
  return ticks;
}

export interface Stats {
  min: number;
  avg: number;
  max: number;
  /** Share of time (0..1) beyond an active threshold. */
  outside: number;
}

export function stats(points: readonly ChartPoint[], thresholds: readonly Threshold[], parameter: Parameter): Stats | null {
  if (points.length === 0) return null;
  const own = thresholds.filter((t) => t.parameter === parameter);
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let outside = 0;
  for (const p of points) {
    min = Math.min(min, p.min);
    max = Math.max(max, p.max);
    sum += p.value;
    if (own.some((t) => (t.operator === 'lt' ? p.value < t.value : p.value > t.value))) outside++;
  }
  return { min, max, avg: sum / points.length, outside: outside / points.length };
}

/** First time the curve goes beyond the threshold, null if never. */
export function firstBreach(points: readonly ChartPoint[], threshold: Threshold): number | null {
  const hit = points.find((p) => (threshold.operator === 'lt' ? p.value < threshold.value : p.value > threshold.value));
  return hit?.t ?? null;
}

/** Index of the point closest to `t` (points sorted by time). */
export function nearestIndex(points: readonly ChartPoint[], t: number): number {
  if (points.length === 0) return -1;
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t < t) lo = mid;
    else hi = mid;
  }
  return Math.abs(points[lo].t - t) <= Math.abs(points[hi].t - t) ? lo : hi;
}
