import type { Alarm, Measurement, MonitorConfig, Parameter, Threshold } from './api.types';

/**
 * Display state of a monitor, most urgent first.
 * - critical: an active threshold alarm;
 * - technical: an active technical alarm (e.g. SpO2 probe disconnected);
 * - stopped: sending was stopped from the console;
 * - stale: it should send but nothing arrived recently (lost link, monitor off);
 * - no-data: never received anything;
 * - stable: everything fine.
 */
export type MonitorStatus = 'critical' | 'technical' | 'stopped' | 'stale' | 'no-data' | 'stable';

export const STATUS_ORDER: readonly MonitorStatus[] = ['critical', 'technical', 'stale', 'stopped', 'no-data', 'stable'];

/** The simulator publishes every 200 ms: 3 s without data is clearly abnormal. */
export const STALE_AFTER_MS = 3_000;

/**
 * @param lastSeenAt browser time (ms) of the last measurement received, null if none.
 *   Browser time is used on purpose: the server clock may differ from the workstation's.
 */
export function monitorStatus(
  config: MonitorConfig,
  lastSeenAt: number | null,
  activeAlarms: readonly Alarm[],
  now: number,
): MonitorStatus {
  if (activeAlarms.some((a) => a.type === 'threshold')) return 'critical';
  if (activeAlarms.some((a) => a.type === 'technical')) return 'technical';
  if (!config.sending) return 'stopped';
  if (lastSeenAt === null) return 'no-data';
  if (now - lastSeenAt > STALE_AFTER_MS) return 'stale';
  return 'stable';
}

/**
 * State of one parameter tile.
 * - disabled: the parameter is not sent (chosen in the console);
 * - disconnected: it should be sent but the value is null (sensor unplugged);
 * - alarm: an active threshold alarm on this parameter;
 * - ok: a value within thresholds.
 */
export type ParameterStatus = 'disabled' | 'disconnected' | 'alarm' | 'ok';

export function parameterStatus(
  parameter: Parameter,
  config: MonitorConfig,
  latest: Measurement | null,
  activeAlarms: readonly Alarm[],
): ParameterStatus {
  if (!config.parameters[parameter]) return 'disabled';
  if (activeAlarms.some((a) => a.parameter === parameter && a.type === 'threshold')) return 'alarm';
  if (latest && latest[parameter] === null) return 'disconnected';
  if (activeAlarms.some((a) => a.parameter === parameter && a.type === 'technical')) return 'disconnected';
  return 'ok';
}

/** Thresholds of one parameter, low limit first. */
export function thresholdsOf(parameter: Parameter, thresholds: readonly Threshold[]) {
  return {
    low: thresholds.find((t) => t.parameter === parameter && t.operator === 'lt')?.value ?? null,
    high: thresholds.find((t) => t.parameter === parameter && t.operator === 'gt')?.value ?? null,
  };
}

/** Sort key: most urgent state first, then device id. */
export function compareByUrgency(
  a: { status: MonitorStatus; deviceId: string },
  b: { status: MonitorStatus; deviceId: string },
): number {
  return STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.deviceId.localeCompare(b.deviceId);
}
