import type { Parameter } from './api.types';

const oneDecimal = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const shortTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

export const PARAMETER_LABEL: Record<Parameter, string> = { spo2: 'SpO2', temperature: 'Température' };
export const PARAMETER_UNIT: Record<Parameter, string> = { spo2: '%', temperature: '°C' };

/** 36.85 → "36,9" for temperature, 97 → "97" for SpO2, null → "--". */
export function formatValue(parameter: Parameter, value: number | null | undefined): string {
  if (value === null || value === undefined) return '--';
  return parameter === 'temperature' ? oneDecimal.format(value) : integer.format(value);
}

export function formatWithUnit(parameter: Parameter, value: number | null | undefined): string {
  return `${formatValue(parameter, value)} ${PARAMETER_UNIT[parameter]}`;
}

export function formatTime(iso: string | number | null | undefined, withSeconds = true): string {
  if (iso === null || iso === undefined) return '--';
  const date = new Date(iso);
  return withSeconds ? time.format(date) : shortTime.format(date);
}

/** 215 000 ms → "3 min 35 s", 8 000 → "8 s", 3 700 000 → "1 h 01 min". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/** Text of an alarm condition: "SpO2 86 % < 90 %", "Capteur SpO2 débranché". */
export function alarmCondition(alarm: {
  type: 'threshold' | 'technical';
  parameter: Parameter;
  operator: 'lt' | 'gt' | null;
  threshold: number | null;
  raisedValue: number | null;
}): string {
  const label = PARAMETER_LABEL[alarm.parameter];
  if (alarm.type === 'technical') return `Capteur ${label} débranché`;
  const sign = alarm.operator === 'gt' ? '>' : '<';
  const value = alarm.raisedValue === null ? '' : ` ${formatWithUnit(alarm.parameter, alarm.raisedValue)}`;
  return `${label}${value} ${sign} ${formatWithUnit(alarm.parameter, alarm.threshold)}`;
}

export const SCENARIO_LABEL: Record<string, string> = {
  normal: 'normal',
  desaturation: 'désaturation',
  fever: 'fièvre',
  hypothermia: 'hypothermie',
  'sensor-disconnected': 'capteur intermittent',
};
