import type { Alarm, Measurement, MonitorConfig } from './api.types';
import { formatDuration, formatValue } from './format';
import { compareByUrgency, monitorStatus, parameterStatus } from './monitor-status';

const config = (overrides: Partial<MonitorConfig> = {}): MonitorConfig => ({
  deviceId: 'MON-001',
  patientId: 'PAT-0001',
  scenario: 'normal',
  sending: true,
  parameters: { spo2: true, temperature: true },
  thresholds: [],
  ...overrides,
});
const latest = (overrides: Partial<Measurement> = {}): Measurement => ({
  deviceId: 'MON-001',
  patientId: 'PAT-0001',
  sequence: 1,
  measuredAt: '2026-12-17T10:00:00.000Z',
  receivedAt: '2026-12-17T10:00:00.000Z',
  scenario: 'normal',
  spo2: 97,
  temperature: 36.8,
  ...overrides,
});
const alarm = (type: Alarm['type'], parameter: Alarm['parameter'] = 'spo2') => ({ type, parameter }) as Alarm;

describe('monitorStatus', () => {
  const now = 100_000;

  it('puts alarms first: critical, then technical', () => {
    expect(monitorStatus(config(), now, [alarm('technical'), alarm('threshold')], now)).toBe('critical');
    expect(monitorStatus(config({ sending: false }), now, [alarm('technical')], now)).toBe('technical');
  });

  it('distinguishes stopped, no data and stale', () => {
    expect(monitorStatus(config({ sending: false }), null, [], now)).toBe('stopped');
    expect(monitorStatus(config(), null, [], now)).toBe('no-data');
    expect(monitorStatus(config(), now - 5_000, [], now)).toBe('stale');
    expect(monitorStatus(config(), now - 500, [], now)).toBe('stable');
  });

  it('sorts the most urgent first', () => {
    const list = [
      { deviceId: 'MON-001', status: 'stable' as const },
      { deviceId: 'MON-003', status: 'critical' as const },
      { deviceId: 'MON-002', status: 'stopped' as const },
    ];
    expect(list.sort(compareByUrgency).map((m) => m.deviceId)).toEqual(['MON-003', 'MON-002', 'MON-001']);
  });
});

describe('parameterStatus', () => {
  it('tells a disabled parameter from a disconnected sensor', () => {
    const disabled = config({ parameters: { spo2: false, temperature: true } });
    expect(parameterStatus('spo2', disabled, latest({ spo2: null }), [])).toBe('disabled');
    expect(parameterStatus('spo2', config(), latest({ spo2: null }), [])).toBe('disconnected');
    expect(parameterStatus('spo2', config(), latest(), [alarm('threshold')])).toBe('alarm');
    expect(parameterStatus('temperature', config(), latest(), [alarm('threshold')])).toBe('ok');
  });
});

describe('format', () => {
  it('formats values the French way', () => {
    expect(formatValue('temperature', 36.85)).toBe('36,9');
    expect(formatValue('spo2', 97)).toBe('97');
    expect(formatValue('spo2', null)).toBe('--');
  });

  it('formats durations', () => {
    expect(formatDuration(8_000)).toBe('8 s');
    expect(formatDuration(215_000)).toBe('3 min 35 s');
    expect(formatDuration(3_700_000)).toBe('1 h 01 min');
  });
});
