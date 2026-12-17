import { Inject, Injectable } from '@nestjs/common';
import { asc, desc, eq, or, sql } from 'drizzle-orm';
import type { Command, Threshold } from '@starter/contracts';
import { DATABASE, type Database } from '../../database/database.js';
import { commands, monitors, rejectedMessages, type CommandRow, type MonitorRow } from '../../database/schema.js';

@Injectable()
export class MonitorsRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Registers a monitor seen on the broker, or updates its patient / scenario if they changed. */
  async upsertSeen(deviceId: string, patientId: string, scenario: string | null): Promise<void> {
    await this.db
      .insert(monitors)
      .values({ deviceId, patientId, scenario })
      .onConflictDoUpdate({
        target: monitors.deviceId,
        set: {
          patientId,
          scenario: sql`coalesce(excluded.scenario, ${monitors.scenario})`,
          updatedAt: new Date(),
        },
        setWhere: or(
          sql`${monitors.patientId} is distinct from excluded.patient_id`,
          sql`excluded.scenario is not null and ${monitors.scenario} is distinct from excluded.scenario`,
        ),
      });
  }

  async list(): Promise<MonitorRow[]> {
    return this.db.select().from(monitors).orderBy(asc(monitors.deviceId));
  }

  async get(deviceId: string): Promise<MonitorRow | null> {
    const rows = await this.db.select().from(monitors).where(eq(monitors.deviceId, deviceId)).limit(1);
    return rows[0] ?? null;
  }

  /** Records the configuration a monitor was asked to apply, once the broker accepted the command. */
  async applyCommand(deviceId: string, command: Command): Promise<MonitorRow | null> {
    const current = await this.get(deviceId);
    if (!current) return null;

    const changes: Partial<MonitorRow> = {};
    switch (command.command) {
      case 'start':
        changes.sending = true;
        break;
      case 'stop':
        changes.sending = false;
        break;
      case 'set-parameters':
        if (command.spo2 !== undefined) changes.spo2Enabled = command.spo2;
        if (command.temperature !== undefined) changes.temperatureEnabled = command.temperature;
        break;
      case 'set-threshold':
      case 'remove-threshold': {
        // One threshold per parameter + operator: a new one replaces the old one.
        const others = current.thresholds.filter(
          (t) => !(t.parameter === command.parameter && t.operator === command.operator),
        );
        const added: Threshold[] =
          command.command === 'set-threshold'
            ? [{ parameter: command.parameter, operator: command.operator, value: command.value }]
            : [];
        changes.thresholds = [...others, ...added];
        break;
      }
      case 'set-scenario':
        changes.scenario = command.scenario;
        break;
    }

    const [updated] = await this.db
      .update(monitors)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(monitors.deviceId, deviceId))
      .returning();
    return updated ?? null;
  }

  async recordCommand(deviceId: string, payload: Command, status: 'sent' | 'failed'): Promise<CommandRow> {
    const [row] = await this.db.insert(commands).values({ deviceId, payload, status }).returning();
    return row;
  }

  /** Latest commands sent to a monitor, newest first (event journal). */
  async listCommands(deviceId: string, limit: number): Promise<CommandRow[]> {
    return this.db
      .select()
      .from(commands)
      .where(eq(commands.deviceId, deviceId))
      .orderBy(desc(commands.createdAt), desc(commands.id))
      .limit(limit);
  }

  async recordRejected(topic: string, payload: string, reason: string): Promise<void> {
    await this.db.insert(rejectedMessages).values({ topic, payload, reason });
  }
}
