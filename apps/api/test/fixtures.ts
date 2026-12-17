import type { AlertMessage, VitalsMessage } from '@starter/contracts';

export function vitals(overrides: Partial<VitalsMessage> = {}): VitalsMessage {
  return {
    deviceId: 'MON-001',
    patientId: 'PAT-0001',
    sequence: 1,
    timestamp: '2026-12-17T10:00:00.000Z',
    scenario: 'normal',
    spo2: { value: 97, unit: '%' },
    temperature: { value: 36.8, unit: '°C' },
    ...overrides,
  };
}

export function alert(overrides: Partial<AlertMessage> = {}): AlertMessage {
  return {
    alertId: 'MON-002-spo2-lt-1',
    deviceId: 'MON-002',
    patientId: 'PAT-0002',
    timestamp: '2026-12-17T10:00:00.000Z',
    type: 'threshold',
    state: 'raised',
    severity: 'critical',
    parameter: 'spo2',
    operator: 'lt',
    threshold: 90,
    value: 88,
    message: 'SpO2 below 90 %',
    ...overrides,
  };
}

/** Timestamp `seconds` after the fixtures' base time. */
export const at = (seconds: number): string => new Date(Date.parse('2026-12-17T10:00:00.000Z') + seconds * 1000).toISOString();
