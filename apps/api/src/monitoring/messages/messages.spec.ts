import { alert, vitals } from '../../../test/fixtures.js';
import { parseAlertMessage, parseTopic, parseVitalsMessage } from './messages.js';

const vitalsRoute = { deviceId: 'MON-001', kind: 'vitals' } as const;
const alertsRoute = { deviceId: 'MON-002', kind: 'alerts' } as const;
const json = (value: unknown) => Buffer.from(JSON.stringify(value));

describe('parseTopic', () => {
  it('routes vitals and alerts topics', () => {
    expect(parseTopic('monitors/MON-003/vitals')).toEqual({ deviceId: 'MON-003', kind: 'vitals' });
    expect(parseTopic('monitors/MON-003/alerts')).toEqual({ deviceId: 'MON-003', kind: 'alerts' });
  });

  it('ignores other topics, including the broadcast one', () => {
    expect(parseTopic('monitors/MON-003/commands')).toBeNull();
    expect(parseTopic('monitors/all/vitals')).toBeNull();
    expect(parseTopic('monitors/a/b/vitals')).toBeNull();
  });
});

describe('parseVitalsMessage', () => {
  it('accepts a valid message', () => {
    const result = parseVitalsMessage(json(vitals()), vitalsRoute);
    expect(result).toEqual({ ok: true, value: vitals() });
  });

  it('accepts null measurements (parameter disabled or sensor disconnected)', () => {
    const result = parseVitalsMessage(json(vitals({ spo2: null })), vitalsRoute);
    expect(result.ok && result.value.spo2).toBeNull();
  });

  it.each([
    ['invalid JSON', Buffer.from('{oops')],
    ['a JSON array', json([1])],
    ['a deviceId different from the topic', json(vitals({ deviceId: 'MON-009' }))],
    ['a negative sequence', json(vitals({ sequence: -1 }))],
    ['a decimal sequence', json(vitals({ sequence: 1.5 }))],
    ['an invalid timestamp', json(vitals({ timestamp: 'yesterday' }))],
    ['a non-numeric value', json({ ...vitals(), spo2: { value: '97', unit: '%' } })],
    ['a wrong unit', json({ ...vitals(), temperature: { value: 98, unit: '°F' } })],
  ])('rejects %s', (_label, payload) => {
    expect(parseVitalsMessage(payload, vitalsRoute).ok).toBe(false);
  });
});

describe('parseAlertMessage', () => {
  it('accepts a threshold alarm', () => {
    expect(parseAlertMessage(json(alert()), alertsRoute)).toEqual({ ok: true, value: alert() });
  });

  it('accepts a technical alarm without operator nor threshold, and a null value', () => {
    const technical = alert({ type: 'technical', severity: 'warning', value: null });
    delete technical.operator;
    delete technical.threshold;
    const result = parseAlertMessage(json(technical), alertsRoute);
    expect(result).toEqual({ ok: true, value: technical });
  });

  it.each([
    ['an unknown state', json({ ...alert(), state: 'acknowledged' })],
    ['an unknown severity', json({ ...alert(), severity: 'high' })],
    ['a missing alertId', json({ ...alert(), alertId: '' })],
    ['an unknown parameter', json({ ...alert(), parameter: 'heartRate' })],
    ['a deviceId different from the topic', json(alert({ deviceId: 'MON-001' }))],
  ])('rejects %s', (_label, payload) => {
    expect(parseAlertMessage(payload, alertsRoute).ok).toBe(false);
  });
});
