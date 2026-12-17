import type { Alarm } from '../../core/api.types';
import { buildJournal, commandText } from './journal';

const alarm: Alarm = {
  alertId: 'A1',
  deviceId: 'MON-002',
  patientId: 'PAT-0002',
  type: 'threshold',
  severity: 'critical',
  parameter: 'spo2',
  operator: 'lt',
  threshold: 90,
  active: false,
  raisedAt: '2026-12-17T10:00:00.000Z',
  raisedValue: 89,
  raisedMessage: null,
  clearedAt: '2026-12-17T10:02:00.000Z',
  clearedValue: 91,
  clearedMessage: null,
  acknowledgement: { at: '2026-12-17T10:01:00.000Z', by: 'Inf. Diallo', reason: 'Patient vu', comment: null },
};

describe('patient journal', () => {
  it('puts alarms, acknowledgements, commands and gaps in one timeline, newest first', () => {
    const entries = buildJournal(
      [alarm],
      [{ id: 7, command: { command: 'set-threshold', parameter: 'spo2', operator: 'lt', value: 88 }, status: 'sent', createdAt: '2026-12-17T10:03:00.000Z' }],
      [{ kind: 'gap', afterSequence: 10, beforeSequence: 13, lastBefore: '2026-12-17T09:59:00.000Z', firstAfter: '2026-12-17T09:59:01.000Z', missing: 2 }],
    );
    expect(entries.map((e) => e.text)).toEqual([
      'Seuil SpO2 < fixé à 88 %',
      'Alarme critique terminée',
      'Alarme critique acquittée par Inf. Diallo',
      'Alarme critique levée',
      '2 mesures manquantes',
    ]);
    expect(entries[1].detail).toBe('Valeur revenue à 91 %');
    expect(entries[4].detail).toBe('Séquences 11 à 12 jamais reçues');
  });

  it('describes every command in French', () => {
    expect(commandText({ command: 'stop' })).toBe('Envoi des mesures arrêté');
    expect(commandText({ command: 'set-parameters', spo2: true, temperature: false })).toBe('Paramètres transmis : SpO2');
    expect(commandText({ command: 'remove-threshold', parameter: 'temperature', operator: 'gt' })).toBe('Seuil Température haut supprimé');
  });
});
