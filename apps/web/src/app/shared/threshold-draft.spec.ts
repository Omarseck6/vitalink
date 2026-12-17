import { breaches, thresholdCommands, toRows, toThresholds, validateRows } from './threshold-draft';

const defaults = [
  { parameter: 'spo2' as const, operator: 'lt' as const, value: 90 },
  { parameter: 'temperature' as const, operator: 'lt' as const, value: 35 },
  { parameter: 'temperature' as const, operator: 'gt' as const, value: 38.5 },
];

describe('threshold draft', () => {
  it('round-trips the current thresholds', () => {
    const rows = toRows(defaults);
    expect(rows.filter((r) => r.enabled)).toHaveLength(3);
    expect(toThresholds(rows)).toEqual(defaults);
  });

  it('sends only what changed', () => {
    const rows = toRows(defaults);
    rows[0].value = 88; // SpO2 <
    rows[3].enabled = false; // temperature >
    expect(thresholdCommands(defaults, rows)).toEqual([
      { command: 'set-threshold', parameter: 'spo2', operator: 'lt', value: 88 },
      { command: 'remove-threshold', parameter: 'temperature', operator: 'gt' },
    ]);
    expect(thresholdCommands(defaults, toRows(defaults))).toEqual([]);
  });

  it('rejects out-of-range values and a high limit under the low one', () => {
    const rows = toRows(defaults);
    rows[0].value = 120;
    rows[3].value = 34;
    const errors = validateRows(rows);
    expect(errors[0]).toBe('Entre 50 et 100');
    expect(errors[3]).toBe('Doit être au-dessus du seuil bas');
    expect(errors[2]).toBe('');
  });

  it('tells whether the current value would raise an alarm', () => {
    expect(breaches({ parameter: 'spo2', operator: 'lt', value: 92 }, 91)).toBe(true);
    expect(breaches({ parameter: 'temperature', operator: 'gt', value: 38.5 }, 38.5)).toBe(false);
    expect(breaches({ parameter: 'spo2', operator: 'lt', value: 92 }, null)).toBe(false);
  });
});
