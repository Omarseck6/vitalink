import { Injectable, Logger } from '@nestjs/common';
import { toAlarmView, toMeasurementView } from '../api/views.js';
import { LiveEventsService } from '../live/live-events.js';
import { parseAlertMessage, parseTopic, parseVitalsMessage, type TopicRoute } from '../messages/messages.js';
import { AlarmsRepository } from '../persistence/alarms.repository.js';
import { MeasurementsRepository } from '../persistence/measurements.repository.js';
import { MonitorsRepository } from '../persistence/monitors.repository.js';

export type IngestionOutcome = 'stored' | 'duplicate' | 'rejected' | 'ignored';

const MAX_REJECTED_PAYLOAD_LENGTH = 10_000;

/**
 * Turns one MQTT message into stored data. It resolves only once the data is committed
 * (or recorded as rejected): the MQTT layer acknowledges the message after that, never before.
 * It throws on storage errors so that the caller retries instead of acknowledging.
 */
@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);
  /** Last patient / scenario registered per monitor, to avoid an upsert per message. */
  private readonly registered = new Map<string, string>();
  /** Last stored sequence and time per monitor, to detect a monitor restart. */
  private readonly lastSeen = new Map<string, { sequence: number; at: number }>();

  constructor(
    private readonly measurements: MeasurementsRepository,
    private readonly alarms: AlarmsRepository,
    private readonly monitors: MonitorsRepository,
    private readonly live: LiveEventsService,
  ) {}

  async handle(topic: string, payload: Buffer | string): Promise<IngestionOutcome> {
    const route = parseTopic(topic);
    if (!route) {
      this.logger.warn(`Ignoring a message on an unexpected topic: ${topic}`);
      return 'ignored';
    }
    return route.kind === 'vitals' ? this.handleVitals(topic, route, payload) : this.handleAlert(topic, route, payload);
  }

  private async handleVitals(topic: string, route: TopicRoute, payload: Buffer | string): Promise<IngestionOutcome> {
    const parsed = parseVitalsMessage(payload, route);
    if (!parsed.ok) return this.reject(topic, payload, parsed.reason);

    const message = parsed.value;
    await this.registerMonitor(message.deviceId, message.patientId, message.scenario);
    if (!this.lastSeen.has(message.deviceId)) {
      // After an API restart: compare with what is stored, to notice a restart that happened meanwhile.
      const latest = await this.measurements.latest(message.deviceId);
      if (latest) this.lastSeen.set(message.deviceId, { sequence: latest.sequence, at: latest.measuredAt.getTime() });
    }
    const row = await this.measurements.insert(message);
    if (!row) {
      this.logger.debug(`Duplicate vitals ignored: ${message.deviceId} #${message.sequence}`);
      return 'duplicate';
    }
    this.live.publish({ type: 'vitals', data: toMeasurementView(row) });
    await this.detectRestart(row.deviceId, row.sequence, row.measuredAt);
    return 'stored';
  }

  private async handleAlert(topic: string, route: TopicRoute, payload: Buffer | string): Promise<IngestionOutcome> {
    const parsed = parseAlertMessage(payload, route);
    if (!parsed.ok) return this.reject(topic, payload, parsed.reason);

    const message = parsed.value;
    await this.registerMonitor(message.deviceId, message.patientId, null);
    const alarm = await this.alarms.recordEvent(message);
    if (!alarm) {
      this.logger.debug(`Duplicate alarm event ignored: ${message.alertId} (${message.state})`);
      return 'duplicate';
    }
    this.logger.log(`Alarm ${message.state}: ${message.deviceId} ${message.message}`);
    this.live.publish({ type: 'alarm', data: toAlarmView(alarm) });
    return 'stored';
  }

  private async registerMonitor(deviceId: string, patientId: string, scenario: string | null): Promise<void> {
    const key = `${patientId}|${scenario ?? ''}`;
    const known = this.registered.get(deviceId);
    // Alarm messages carry no scenario: only the patient matters for them.
    if (known === key || (scenario === null && known?.startsWith(`${patientId}|`))) return;
    await this.monitors.upsertSeen(deviceId, patientId, scenario);
    this.registered.set(deviceId, key);
  }

  /** The simulator restarts its sequence at 1: a lower sequence at a later time means a restart. */
  private async detectRestart(deviceId: string, sequence: number, measuredAt: Date): Promise<void> {
    const previous = this.lastSeen.get(deviceId);
    const at = measuredAt.getTime();
    if (previous && at < previous.at) return; // late redelivery: not newer than what we know
    this.lastSeen.set(deviceId, { sequence, at });
    if (previous && sequence < previous.sequence) {
      this.logger.warn(`${deviceId} restarted (sequence ${previous.sequence} -> ${sequence})`);
      // The restarted monitor forgot its alarms and will never clear them: close those raised
      // before the restart. It raises them again if the condition still holds.
      const closed = await this.alarms.closeOnRestart(deviceId, new Date(previous.at), measuredAt);
      for (const alarm of closed) this.live.publish({ type: 'alarm', data: toAlarmView(alarm) });
      this.live.publish({ type: 'restart', data: { deviceId, at: measuredAt.toISOString() } });
    }
  }

  /** A malformed message is kept for investigation, then acknowledged: retrying it would never succeed. */
  private async reject(topic: string, payload: Buffer | string, reason: string): Promise<IngestionOutcome> {
    this.logger.warn(`Rejected message on ${topic}: ${reason}`);
    await this.monitors.recordRejected(topic, payload.toString().slice(0, MAX_REJECTED_PAYLOAD_LENGTH), reason);
    return 'rejected';
  }
}
