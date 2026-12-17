import {
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { AlertMessage, Command, Threshold } from '@starter/contracts';

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Default alarm thresholds of the simulator (docs/SIMULATEUR.md). */
export const DEFAULT_THRESHOLDS: Threshold[] = [
  { parameter: 'spo2', operator: 'lt', value: 90 },
  { parameter: 'temperature', operator: 'lt', value: 35 },
  { parameter: 'temperature', operator: 'gt', value: 38.5 },
];

/**
 * One row per monitor seen on the broker, plus the configuration we asked it to apply
 * (sending state, enabled parameters, thresholds). The simulator does not publish its
 * configuration, so this table is the source of truth for what the console displays.
 */
export const monitors = pgTable('monitors', {
  deviceId: text('device_id').primaryKey(),
  patientId: text('patient_id').notNull(),
  scenario: text('scenario'),
  sending: boolean('sending').notNull().default(true),
  spo2Enabled: boolean('spo2_enabled').notNull().default(true),
  temperatureEnabled: boolean('temperature_enabled').notNull().default(true),
  thresholds: jsonb('thresholds').$type<Threshold[]>().notNull().default(DEFAULT_THRESHOLDS),
  firstSeenAt: timestamptz('first_seen_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

/**
 * One row per vitals message. The unique index makes ingestion idempotent: a message
 * delivered twice (MQTT QoS 1 is at-least-once) has the same device, timestamp and
 * sequence, so the second insert is ignored. The timestamp is part of the key because
 * the simulator restarts its sequence at 1. The same index serves time-range queries.
 */
export const measurements = pgTable(
  'measurements',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    deviceId: text('device_id').notNull(),
    patientId: text('patient_id').notNull(),
    sequence: integer('sequence').notNull(),
    measuredAt: timestamptz('measured_at').notNull(),
    receivedAt: timestamptz('received_at').notNull().defaultNow(),
    scenario: text('scenario').notNull(),
    spo2: doublePrecision('spo2'),
    temperature: doublePrecision('temperature'),
  },
  (t) => [uniqueIndex('measurements_device_time_sequence_uq').on(t.deviceId, t.measuredAt, t.sequence)],
);

/**
 * One row per alarm (raised + cleared share the same alertId), with its acknowledgement.
 * Built from alarm_events, which keeps every raw message.
 */
export const alarms = pgTable(
  'alarms',
  {
    alertId: text('alert_id').primaryKey(),
    deviceId: text('device_id').notNull(),
    patientId: text('patient_id').notNull(),
    type: text('type').$type<AlertMessage['type']>().notNull(),
    severity: text('severity').$type<AlertMessage['severity']>().notNull(),
    parameter: text('parameter').$type<AlertMessage['parameter']>().notNull(),
    operator: text('operator').$type<NonNullable<AlertMessage['operator']>>(),
    threshold: doublePrecision('threshold'),
    raisedAt: timestamptz('raised_at'),
    raisedValue: doublePrecision('raised_value'),
    raisedMessage: text('raised_message'),
    clearedAt: timestamptz('cleared_at'),
    clearedValue: doublePrecision('cleared_value'),
    clearedMessage: text('cleared_message'),
    acknowledgedAt: timestamptz('acknowledged_at'),
    acknowledgedBy: text('acknowledged_by'),
    acknowledgementReason: text('acknowledgement_reason'),
    acknowledgementComment: text('acknowledgement_comment'),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('alarms_device_raised_idx').on(t.deviceId, t.raisedAt), index('alarms_raised_idx').on(t.raisedAt)],
);

/** Every alarm message as received. Unique per (alertId, state): duplicates are ignored. */
export const alarmEvents = pgTable(
  'alarm_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    alertId: text('alert_id').notNull(),
    deviceId: text('device_id').notNull(),
    state: text('state').$type<AlertMessage['state']>().notNull(),
    occurredAt: timestamptz('occurred_at').notNull(),
    receivedAt: timestamptz('received_at').notNull().defaultNow(),
    payload: jsonb('payload').$type<AlertMessage>().notNull(),
  },
  (t) => [
    uniqueIndex('alarm_events_alert_state_uq').on(t.alertId, t.state),
    index('alarm_events_device_time_idx').on(t.deviceId, t.occurredAt),
  ],
);

/** Commands sent to the monitors, for the event journal and auditing. */
export const commands = pgTable(
  'commands',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    deviceId: text('device_id').notNull(),
    payload: jsonb('payload').$type<Command>().notNull(),
    status: text('status').$type<'sent' | 'failed'>().notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('commands_device_time_idx').on(t.deviceId, t.createdAt)],
);

/** Messages that could not be parsed: kept for investigation instead of being dropped. */
export const rejectedMessages = pgTable('rejected_messages', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  topic: text('topic').notNull(),
  payload: text('payload').notNull(),
  reason: text('reason').notNull(),
  receivedAt: timestamptz('received_at').notNull().defaultNow(),
});

export type MonitorRow = typeof monitors.$inferSelect;
export type MeasurementRow = typeof measurements.$inferSelect;
export type AlarmRow = typeof alarms.$inferSelect;
export type CommandRow = typeof commands.$inferSelect;
