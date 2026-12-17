import { parseCommand } from './command.js';

describe('parseCommand', () => {
  it.each([
    { command: 'start' },
    { command: 'stop' },
    { command: 'set-parameters', spo2: true, temperature: false },
    { command: 'set-parameters', temperature: true },
    { command: 'set-threshold', parameter: 'spo2', operator: 'lt', value: 88 },
    { command: 'set-threshold', parameter: 'temperature', operator: 'gt', value: 38.2 },
    { command: 'remove-threshold', parameter: 'temperature', operator: 'lt' },
    { command: 'set-scenario', scenario: 'fever' },
  ])('accepts %o', (body) => {
    expect(parseCommand(body)).toEqual(body);
  });

  it('drops unknown fields', () => {
    expect(parseCommand({ command: 'stop', extra: 1 })).toEqual({ command: 'stop' });
  });

  it.each([
    null,
    'stop',
    { command: 'reboot' },
    { command: 'set-parameters' },
    { command: 'set-parameters', spo2: false, temperature: false },
    { command: 'set-parameters', spo2: 'yes' },
    { command: 'set-threshold', parameter: 'spo2', operator: 'lt' },
    { command: 'set-threshold', parameter: 'spo2', operator: 'eq', value: 90 },
    { command: 'set-threshold', parameter: 'spo2', operator: 'lt', value: 120 },
    { command: 'set-threshold', parameter: 'temperature', operator: 'gt', value: Number.NaN },
    { command: 'set-scenario', scenario: 'party' },
  ])('rejects %o', (body) => {
    expect(parseCommand(body)).toBeNull();
  });
});
