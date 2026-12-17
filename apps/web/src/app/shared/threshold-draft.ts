import type { Command, Operator, Parameter, Threshold } from '../core/api.types';

/** Editable thresholds of the settings panel: one row per parameter and direction. */
export interface ThresholdRow {
  parameter: Parameter;
  operator: Operator;
  enabled: boolean;
  value: number | null;
}

export const THRESHOLD_LIMITS: Record<Parameter, { min: number; max: number; step: number }> = {
  spo2: { min: 50, max: 100, step: 1 },
  temperature: { min: 25, max: 45, step: 0.1 },
};

const ROWS: { parameter: Parameter; operator: Operator; fallback: number }[] = [
  { parameter: 'spo2', operator: 'lt', fallback: 90 },
  { parameter: 'spo2', operator: 'gt', fallback: 100 },
  { parameter: 'temperature', operator: 'lt', fallback: 35 },
  { parameter: 'temperature', operator: 'gt', fallback: 38.5 },
];

export function toRows(thresholds: readonly Threshold[]): ThresholdRow[] {
  return ROWS.map(({ parameter, operator, fallback }) => {
    const current = thresholds.find((t) => t.parameter === parameter && t.operator === operator);
    return { parameter, operator, enabled: !!current, value: current?.value ?? fallback };
  });
}

export function toThresholds(rows: readonly ThresholdRow[]): Threshold[] {
  return rows
    .filter((r) => r.enabled && r.value !== null)
    .map((r) => ({ parameter: r.parameter, operator: r.operator, value: r.value as number }));
}

/** Error message per row (French, shown under the field), empty when valid. */
export function validateRows(rows: readonly ThresholdRow[]): string[] {
  return rows.map((row) => {
    if (!row.enabled) return '';
    const limits = THRESHOLD_LIMITS[row.parameter];
    if (row.value === null || Number.isNaN(row.value)) return 'Valeur requise';
    if (row.value < limits.min || row.value > limits.max) return `Entre ${limits.min} et ${limits.max}`;
    if (row.operator === 'gt') {
      const low = rows.find((r) => r.parameter === row.parameter && r.operator === 'lt');
      if (low?.enabled && low.value !== null && row.value <= low.value) return 'Doit être au-dessus du seuil bas';
    }
    return '';
  });
}

/** Commands that turn the current thresholds into the draft ones (only what changed). */
export function thresholdCommands(current: readonly Threshold[], rows: readonly ThresholdRow[]): Command[] {
  const commands: Command[] = [];
  for (const row of rows) {
    const existing = current.find((t) => t.parameter === row.parameter && t.operator === row.operator);
    if (row.enabled && row.value !== null && existing?.value !== row.value) {
      commands.push({ command: 'set-threshold', parameter: row.parameter, operator: row.operator, value: row.value });
    } else if (!row.enabled && existing) {
      commands.push({ command: 'remove-threshold', parameter: row.parameter, operator: row.operator });
    }
  }
  return commands;
}

/** Would the current value raise an alarm with this threshold? */
export function breaches(threshold: Threshold, value: number | null | undefined): boolean {
  if (value === null || value === undefined) return false;
  return threshold.operator === 'lt' ? value < threshold.value : value > threshold.value;
}
