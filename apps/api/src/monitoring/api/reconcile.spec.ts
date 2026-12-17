import { DEFAULT_THRESHOLDS, type MonitorRow } from '../../database/schema.js';
import { reconcileCommands } from './reconcile.js';

const monitor = (overrides: Partial<MonitorRow> = {}): MonitorRow => ({
  deviceId: 'MON-001',
  patientId: 'PAT-0001',
  scenario: 'normal',
  sending: true,
  spo2Enabled: true,
  temperatureEnabled: true,
  thresholds: DEFAULT_THRESHOLDS,
  firstSeenAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

describe('reconcileCommands', () => {
  it('sends nothing when the console configuration is the default one', () => {
    expect(reconcileCommands(monitor())).toEqual([]);
  });

  it('restores thresholds, parameters and the stopped state', () => {
    const commands = reconcileCommands(
      monitor({
        sending: false,
        temperatureEnabled: false,
        thresholds: [
          { parameter: 'spo2', operator: 'lt', value: 88 },
          { parameter: 'temperature', operator: 'gt', value: 38.5 },
        ],
      }),
    );

    expect(commands).toEqual([
      { command: 'remove-threshold', parameter: 'temperature', operator: 'lt' },
      { command: 'set-threshold', parameter: 'spo2', operator: 'lt', value: 88 },
      { command: 'set-parameters', spo2: true, temperature: false },
      { command: 'stop' },
    ]);
  });
});
