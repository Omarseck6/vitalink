import type { Command, Operator, Parameter, Threshold } from '@starter/contracts';

/** JSON shapes of the VitaLink API (apps/api/src/monitoring/api/views.ts). Dates are ISO 8601. */

export interface Measurement {
  deviceId: string;
  patientId: string;
  sequence: number;
  measuredAt: string;
  receivedAt: string;
  scenario: string;
  spo2: number | null;
  temperature: number | null;
}

export interface Acknowledgement {
  at: string;
  by: string;
  reason: string;
  comment: string | null;
}

export interface Alarm {
  alertId: string;
  deviceId: string;
  patientId: string;
  type: 'threshold' | 'technical';
  severity: 'critical' | 'warning';
  parameter: Parameter;
  operator: 'lt' | 'gt' | null;
  threshold: number | null;
  active: boolean;
  raisedAt: string | null;
  raisedValue: number | null;
  raisedMessage: string | null;
  clearedAt: string | null;
  clearedValue: number | null;
  clearedMessage: string | null;
  acknowledgement: Acknowledgement | null;
}

export interface MonitorConfig {
  deviceId: string;
  patientId: string;
  scenario: string | null;
  sending: boolean;
  parameters: { spo2: boolean; temperature: boolean };
  thresholds: Threshold[];
}

export interface Monitor extends MonitorConfig {
  latest: Measurement | null;
  activeAlarms: Alarm[];
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface MeasurementPage extends Page<Measurement> {
  from: string;
  to: string;
}

export interface SeriesBucket {
  bucketStart: string;
  count: number;
  spo2Min: number | null;
  spo2Avg: number | null;
  spo2Max: number | null;
  temperatureMin: number | null;
  temperatureAvg: number | null;
  temperatureMax: number | null;
}

export interface Series {
  from: string;
  to: string;
  bucketSeconds: number;
  buckets: SeriesBucket[];
}

export interface SequenceGap {
  kind: 'gap' | 'restart';
  afterSequence: number;
  beforeSequence: number;
  lastBefore: string;
  firstAfter: string;
  missing: number;
}

export interface Gaps {
  from: string;
  to: string;
  missingTotal: number;
  gaps: SequenceGap[];
}

export type BrokerStatus = 'connecting' | 'connected' | 'disconnected';

export interface Health {
  status: 'ok' | 'degraded';
  database: 'up' | 'down';
  broker: BrokerStatus;
}

export interface CommandLog {
  id: number;
  command: Command;
  status: 'sent' | 'failed';
  createdAt: string;
}

export interface AcknowledgeRequest {
  acknowledgedBy: string;
  reason: string;
  comment?: string;
}

export type { Command, Operator, Parameter, Threshold };
