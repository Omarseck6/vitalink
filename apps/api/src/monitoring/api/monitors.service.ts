import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { filter, type Subscription } from 'rxjs';
import type { Command } from '@starter/contracts';
import { LiveEventsService } from '../live/live-events.js';
import { MqttService } from '../mqtt/mqtt.service.js';
import { AlarmsRepository } from '../persistence/alarms.repository.js';
import { MeasurementsRepository } from '../persistence/measurements.repository.js';
import { MonitorsRepository } from '../persistence/monitors.repository.js';
import { reconcileCommands } from './reconcile.js';
import {
  toAlarmView,
  toMeasurementView,
  toMonitorConfigView,
  type AlarmView,
  type MonitorConfigView,
  type MonitorView,
} from './views.js';

@Injectable()
export class MonitorsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonitorsService.name);
  private restarts?: Subscription;

  constructor(
    private readonly monitors: MonitorsRepository,
    private readonly measurements: MeasurementsRepository,
    private readonly alarms: AlarmsRepository,
    private readonly mqtt: MqttService,
    private readonly live: LiveEventsService,
  ) {}

  onModuleInit(): void {
    this.restarts = this.live.events$
      .pipe(filter((e) => e.type === 'restart'))
      .subscribe((e) => void this.reapplyConfiguration(e.data.deviceId));
  }

  onModuleDestroy(): void {
    this.restarts?.unsubscribe();
  }

  /**
   * A restarted monitor is back to its defaults: send it again the configuration chosen
   * in the console, so that what the console shows stays true.
   */
  async reapplyConfiguration(deviceId: string): Promise<void> {
    try {
      const monitor = await this.monitors.get(deviceId);
      if (!monitor) return;
      for (const command of reconcileCommands(monitor)) {
        await this.mqtt.publishCommand(deviceId, command);
        await this.monitors.recordCommand(deviceId, command, 'sent');
      }
    } catch (error) {
      this.logger.error(
        `Could not re-apply the configuration of ${deviceId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /** Every monitor with its configuration, latest measurement and active alarms. */
  async list(): Promise<MonitorView[]> {
    const [rows, active] = await Promise.all([
      this.monitors.list(),
      this.alarms.find({ status: 'active', limit: 1000, cursor: null }),
    ]);
    const latest = await Promise.all(rows.map((m) => this.measurements.latest(m.deviceId)));
    return rows.map((row, i) => ({
      ...toMonitorConfigView(row),
      latest: latest[i] ? toMeasurementView(latest[i]) : null,
      activeAlarms: active.items.filter((a) => a.deviceId === row.deviceId).map(toAlarmView),
    }));
  }

  async get(deviceId: string): Promise<MonitorView> {
    const row = await this.monitors.get(deviceId);
    if (!row) throw new NotFoundException('Moniteur introuvable.');
    const [latest, active] = await Promise.all([
      this.measurements.latest(deviceId),
      this.alarms.find({ status: 'active', deviceId, limit: 1000, cursor: null }),
    ]);
    return {
      ...toMonitorConfigView(row),
      latest: latest ? toMeasurementView(latest) : null,
      activeAlarms: active.items.map((a): AlarmView => toAlarmView(a)),
    };
  }

  /**
   * Publishes a command to a monitor (QoS 1) and, once the broker has accepted it,
   * records the new configuration and pushes it to the consoles.
   */
  async sendCommand(deviceId: string, command: Command): Promise<MonitorConfigView> {
    if (!(await this.monitors.get(deviceId))) throw new NotFoundException('Moniteur introuvable.');

    try {
      await this.mqtt.publishCommand(deviceId, command);
    } catch (error) {
      this.logger.error(
        `Command ${command.command} to ${deviceId} failed`,
        error instanceof Error ? error.stack : String(error),
      );
      await this.monitors.recordCommand(deviceId, command, 'failed');
      // 503: the user gets the generic message, the cause stays in the logs.
      throw new ServiceUnavailableException();
    }

    await this.monitors.recordCommand(deviceId, command, 'sent');
    const updated = await this.monitors.applyCommand(deviceId, command);
    if (!updated) throw new NotFoundException('Moniteur introuvable.');
    const view = toMonitorConfigView(updated);
    this.live.publish({ type: 'monitor', data: view });
    return view;
  }
}
