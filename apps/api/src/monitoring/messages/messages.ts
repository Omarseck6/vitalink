import type { AlertMessage, Measurement, VitalsMessage } from '@starter/contracts';

/**
 * Validation of the simulator's MQTT payloads (formats in @starter/contracts).
 * The broker is an external input: nothing is trusted before being checked here.
 */
export type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: string };

export type TopicKind = 'vitals' | 'alerts';
export interface TopicRoute {
  deviceId: string;
  kind: TopicKind;
}

const TOPIC_PATTERN = /^monitors\/([^/]+)\/(vitals|alerts)$/;

/** monitors/{deviceId}/vitals | alerts -> route, anything else -> null */
export function parseTopic(topic: string): TopicRoute | null {
  const match = TOPIC_PATTERN.exec(topic);
  if (!match || match[1] === 'all') return null;
  return { deviceId: match[1], kind: match[2] as TopicKind };
}

type Json = Record<string, unknown>;

function parseJsonObject(payload: Buffer | string): ParseResult<Json> {
  try {
    const value: unknown = JSON.parse(payload.toString());
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false, reason: 'payload is not a JSON object' };
    }
    return { ok: true, value: value as Json };
  } catch {
    return { ok: false, reason: 'payload is not valid JSON' };
  }
}

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isIsoDate = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function parseMeasurement(value: unknown, unit: string): ParseResult<Measurement | null> {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== 'object' || Array.isArray(value)) return { ok: false, reason: 'measurement is not an object' };
  const m = value as Json;
  if (!isFiniteNumber(m['value'])) return { ok: false, reason: 'measurement value is not a number' };
  if (m['unit'] !== unit) return { ok: false, reason: `unexpected unit ${String(m['unit'])}` };
  return { ok: true, value: { value: m['value'], unit } };
}

export function parseVitalsMessage(payload: Buffer | string, route: TopicRoute): ParseResult<VitalsMessage> {
  const json = parseJsonObject(payload);
  if (!json.ok) return json;
  const m = json.value;

  if (m['deviceId'] !== route.deviceId) return { ok: false, reason: 'deviceId does not match the topic' };
  if (!isNonEmptyString(m['patientId'])) return { ok: false, reason: 'missing patientId' };
  if (!Number.isInteger(m['sequence']) || (m['sequence'] as number) < 0) return { ok: false, reason: 'invalid sequence' };
  if (!isIsoDate(m['timestamp'])) return { ok: false, reason: 'invalid timestamp' };
  if (!isNonEmptyString(m['scenario'])) return { ok: false, reason: 'missing scenario' };

  const spo2 = parseMeasurement(m['spo2'], '%');
  if (!spo2.ok) return { ok: false, reason: `spo2: ${spo2.reason}` };
  const temperature = parseMeasurement(m['temperature'], '°C');
  if (!temperature.ok) return { ok: false, reason: `temperature: ${temperature.reason}` };

  return {
    ok: true,
    value: {
      deviceId: route.deviceId,
      patientId: m['patientId'],
      sequence: m['sequence'] as number,
      timestamp: m['timestamp'],
      scenario: m['scenario'] as VitalsMessage['scenario'],
      spo2: spo2.value,
      temperature: temperature.value,
    },
  };
}

export function parseAlertMessage(payload: Buffer | string, route: TopicRoute): ParseResult<AlertMessage> {
  const json = parseJsonObject(payload);
  if (!json.ok) return json;
  const m = json.value;

  if (m['deviceId'] !== route.deviceId) return { ok: false, reason: 'deviceId does not match the topic' };
  if (!isNonEmptyString(m['alertId'])) return { ok: false, reason: 'missing alertId' };
  if (!isNonEmptyString(m['patientId'])) return { ok: false, reason: 'missing patientId' };
  if (!isIsoDate(m['timestamp'])) return { ok: false, reason: 'invalid timestamp' };
  if (m['type'] !== 'threshold' && m['type'] !== 'technical') return { ok: false, reason: 'invalid type' };
  if (m['state'] !== 'raised' && m['state'] !== 'cleared') return { ok: false, reason: 'invalid state' };
  if (m['severity'] !== 'critical' && m['severity'] !== 'warning') return { ok: false, reason: 'invalid severity' };
  if (m['parameter'] !== 'spo2' && m['parameter'] !== 'temperature') return { ok: false, reason: 'invalid parameter' };
  if (m['value'] !== null && !isFiniteNumber(m['value'])) return { ok: false, reason: 'invalid value' };
  if (typeof m['message'] !== 'string') return { ok: false, reason: 'missing message' };

  const operator = m['operator'];
  if (operator !== undefined && operator !== 'lt' && operator !== 'gt') return { ok: false, reason: 'invalid operator' };
  const threshold = m['threshold'];
  if (threshold !== undefined && !isFiniteNumber(threshold)) return { ok: false, reason: 'invalid threshold' };

  return {
    ok: true,
    value: {
      alertId: m['alertId'],
      deviceId: route.deviceId,
      patientId: m['patientId'],
      timestamp: m['timestamp'],
      type: m['type'],
      state: m['state'],
      severity: m['severity'],
      parameter: m['parameter'],
      ...(operator !== undefined && { operator }),
      ...(threshold !== undefined && { threshold }),
      value: m['value'] as number | null,
      message: m['message'],
    },
  };
}
