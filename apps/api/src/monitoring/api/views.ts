import type { Threshold } from '@starter/contracts';
import type { AlarmRow, MeasurementRow, MonitorRow } from '../../database/schema.js';

/** JSON shapes returned by the REST API and pushed on the live stream. Dates are ISO 8601. */

export interface MeasurementView {
  deviceId: string;
  patientId: string;
  sequence: number;
  measuredAt: string;
  receivedAt: string;
  scenario: string;
  spo2: number | null;
  temperature: number | null;
}

export interface AlarmView {
  alertId: string;
  deviceId: string;
  patientId: string;
  type: AlarmRow['type'];
  severity: AlarmRow['severity'];
  parameter: AlarmRow['parameter'];
  operator: AlarmRow['operator'];
  threshold: number | null;
  active: boolean;
  raisedAt: string | null;
  raisedValue: number | null;
  raisedMessage: string | null;
  clearedAt: string | null;
  clearedValue: number | null;
  clearedMessage: string | null;
  acknowledgement: { at: string; by: string; reason: string; comment: string | null } | null;
}

export interface MonitorConfigView {
  deviceId: string;
  patientId: string;
  scenario: string | null;
  sending: boolean;
  parameters: { spo2: boolean; temperature: boolean };
  thresholds: Threshold[];
}

export interface MonitorView extends MonitorConfigView {
  latest: MeasurementView | null;
  activeAlarms: AlarmView[];
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function toMeasurementView(row: MeasurementRow): MeasurementView {
  return {
    deviceId: row.deviceId,
    patientId: row.patientId,
    sequence: row.sequence,
    measuredAt: row.measuredAt.toISOString(),
    receivedAt: row.receivedAt.toISOString(),
    scenario: row.scenario,
    spo2: row.spo2,
    temperature: row.temperature,
  };
}

export function toAlarmView(row: AlarmRow): AlarmView {
  return {
    alertId: row.alertId,
    deviceId: row.deviceId,
    patientId: row.patientId,
    type: row.type,
    severity: row.severity,
    parameter: row.parameter,
    operator: row.operator,
    threshold: row.threshold,
    active: row.raisedAt !== null && row.clearedAt === null,
    raisedAt: iso(row.raisedAt),
    raisedValue: row.raisedValue,
    raisedMessage: row.raisedMessage,
    clearedAt: iso(row.clearedAt),
    clearedValue: row.clearedValue,
    clearedMessage: row.clearedMessage,
    acknowledgement:
      row.acknowledgedAt && row.acknowledgedBy
        ? {
            at: row.acknowledgedAt.toISOString(),
            by: row.acknowledgedBy,
            reason: row.acknowledgementReason ?? '',
            comment: row.acknowledgementComment,
          }
        : null,
  };
}

export function toMonitorConfigView(row: MonitorRow): MonitorConfigView {
  return {
    deviceId: row.deviceId,
    patientId: row.patientId,
    scenario: row.scenario,
    sending: row.sending,
    parameters: { spo2: row.spo2Enabled, temperature: row.temperatureEnabled },
    thresholds: row.thresholds,
  };
}
