import type { Alarm, Command, CommandLog, SequenceGap } from '../../core/api.types';
import { alarmCondition, formatWithUnit, PARAMETER_LABEL, SCENARIO_LABEL } from '../../core/format';

export type JournalTone = 'critical' | 'technical' | 'ok' | 'info' | 'warning';

export interface JournalEntry {
  id: string;
  t: number;
  tone: JournalTone;
  text: string;
  detail?: string;
}

export function commandText(command: Command): string {
  switch (command.command) {
    case 'start':
      return 'Envoi des mesures démarré';
    case 'stop':
      return 'Envoi des mesures arrêté';
    case 'set-parameters': {
      const sent = (['spo2', 'temperature'] as const).filter((p) => command[p] !== false).map((p) => PARAMETER_LABEL[p]);
      return `Paramètres transmis : ${sent.join(', ')}`;
    }
    case 'set-threshold':
      return `Seuil ${PARAMETER_LABEL[command.parameter]} ${command.operator === 'lt' ? '<' : '>'} fixé à ${formatWithUnit(command.parameter, command.value)}`;
    case 'remove-threshold':
      return `Seuil ${PARAMETER_LABEL[command.parameter]} ${command.operator === 'lt' ? 'bas' : 'haut'} supprimé`;
    case 'set-scenario':
      return `Scénario : ${SCENARIO_LABEL[command.scenario] ?? command.scenario}`;
  }
}

/** Alarms, acknowledgements, commands and data gaps of one monitor, newest first. */
export function buildJournal(alarms: readonly Alarm[], commands: readonly CommandLog[], gaps: readonly SequenceGap[]): JournalEntry[] {
  const entries: JournalEntry[] = [];
  for (const a of alarms) {
    const critical = a.type === 'threshold';
    const name = critical ? 'Alarme critique' : 'Alarme technique';
    if (a.raisedAt) {
      entries.push({ id: `${a.alertId}:raised`, t: Date.parse(a.raisedAt), tone: critical ? 'critical' : 'technical', text: `${name} levée`, detail: alarmCondition(a) });
    }
    if (a.acknowledgement) {
      const ack = a.acknowledgement;
      entries.push({
        id: `${a.alertId}:ack`,
        t: Date.parse(ack.at),
        tone: 'info',
        text: `${name} acquittée par ${ack.by}`,
        detail: ack.comment ? `${ack.reason} : ${ack.comment}` : ack.reason,
      });
    }
    if (a.clearedAt) {
      const detail = a.clearedMessage?.startsWith('Closed: the monitor restarted')
        ? 'Moniteur redémarré'
        : a.type === 'technical'
          ? 'Capteur rebranché'
          : a.clearedValue === null
            ? undefined
            : `Valeur revenue à ${formatWithUnit(a.parameter, a.clearedValue)}`;
      entries.push({ id: `${a.alertId}:cleared`, t: Date.parse(a.clearedAt), tone: 'ok', text: `${name} terminée`, detail });
    }
  }
  for (const c of commands) {
    entries.push({
      id: `command:${c.id}`,
      t: Date.parse(c.createdAt),
      tone: c.status === 'failed' ? 'warning' : 'info',
      text: commandText(c.command),
      detail: c.status === 'failed' ? "Commande non transmise au moniteur" : 'Commande envoyée',
    });
  }
  for (const g of gaps) {
    const t = Date.parse(g.firstAfter);
    entries.push(
      g.kind === 'restart'
        ? { id: `gap:${g.firstAfter}`, t, tone: 'warning', text: 'Moniteur redémarré', detail: 'Numérotation des messages remise à zéro' }
        : {
            id: `gap:${g.firstAfter}`,
            t,
            tone: 'warning',
            text: `${g.missing} mesure${g.missing > 1 ? 's' : ''} manquante${g.missing > 1 ? 's' : ''}`,
            detail: `Séquences ${g.afterSequence + 1} à ${g.beforeSequence - 1} jamais reçues`,
          },
    );
  }
  return entries.sort((a, b) => b.t - a.t);
}
