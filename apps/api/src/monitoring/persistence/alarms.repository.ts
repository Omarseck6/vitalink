import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import type { AlertMessage } from '@starter/contracts';
import { DATABASE, type Database } from '../../database/database.js';
import { alarmEvents, alarms, type AlarmRow } from '../../database/schema.js';

/** Set as cleared message when an alarm is closed because its monitor restarted. */
export const RESTART_CLEARED_MESSAGE = 'Closed: the monitor restarted';

export type AlarmStatusFilter = 'active' | 'cleared' | 'all';

export interface AlarmCursor {
  sortAt: Date;
  alertId: string;
}

export interface AlarmQuery {
  status: AlarmStatusFilter;
  deviceId?: string;
  limit: number;
  cursor: AlarmCursor | null;
}

export interface Acknowledgement {
  acknowledgedBy: string;
  reason: string;
  comment: string | null;
}

export type AcknowledgeResult =
  | { outcome: 'acknowledged'; alarm: AlarmRow }
  | { outcome: 'not-found' }
  | { outcome: 'already-acknowledged'; alarm: AlarmRow };

/** Newest first; an alarm only known by its "cleared" message is sorted by that time. */
const sortAt = sql<Date>`coalesce(${alarms.raisedAt}, ${alarms.clearedAt})`;

@Injectable()
export class AlarmsRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Stores one alarm message and updates the alarm it belongs to, atomically.
   * Returns the updated alarm, or null when this exact message (alertId + state)
   * was already stored. Works whatever the arrival order of "raised" and "cleared".
   */
  async recordEvent(message: AlertMessage): Promise<AlarmRow | null> {
    return this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(alarmEvents)
        .values({
          alertId: message.alertId,
          deviceId: message.deviceId,
          state: message.state,
          occurredAt: new Date(message.timestamp),
          payload: message,
        })
        .onConflictDoNothing()
        .returning({ id: alarmEvents.id });
      if (inserted.length === 0) return null;

      const at = new Date(message.timestamp);
      const stateFields =
        message.state === 'raised'
          ? { raisedAt: at, raisedValue: message.value, raisedMessage: message.message }
          : { clearedAt: at, clearedValue: message.value, clearedMessage: message.message };

      const [alarm] = await tx
        .insert(alarms)
        .values({
          alertId: message.alertId,
          deviceId: message.deviceId,
          patientId: message.patientId,
          type: message.type,
          severity: message.severity,
          parameter: message.parameter,
          operator: message.operator ?? null,
          threshold: message.threshold ?? null,
          ...stateFields,
        })
        .onConflictDoUpdate({ target: alarms.alertId, set: { ...stateFields, updatedAt: new Date() } })
        .returning();
      return alarm;
    });
  }

  async find(query: AlarmQuery): Promise<{ items: AlarmRow[]; nextCursor: AlarmCursor | null }> {
    const conditions: (SQL | undefined)[] = [];
    if (query.status === 'active') conditions.push(and(isNotNull(alarms.raisedAt), isNull(alarms.clearedAt)));
    if (query.status === 'cleared') conditions.push(isNotNull(alarms.clearedAt));
    if (query.deviceId) conditions.push(eq(alarms.deviceId, query.deviceId));
    if (query.cursor) {
      conditions.push(
        or(lt(sortAt, query.cursor.sortAt), and(eq(sortAt, query.cursor.sortAt), lt(alarms.alertId, query.cursor.alertId))),
      );
    }

    const rows = await this.db
      .select({ alarm: alarms, sortAt })
      .from(alarms)
      .where(and(...conditions))
      .orderBy(desc(sortAt), desc(alarms.alertId))
      .limit(query.limit + 1);

    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    return {
      items: items.map((r) => r.alarm),
      nextCursor:
        rows.length > query.limit && last ? { sortAt: new Date(last.sortAt), alertId: last.alarm.alertId } : null,
    };
  }

  /** Closes the active alarms of a monitor raised before it restarted (lastBefore = last message before). */
  async closeOnRestart(deviceId: string, lastBefore: Date, restartedAt: Date): Promise<AlarmRow[]> {
    return this.db
      .update(alarms)
      .set({ clearedAt: restartedAt, clearedMessage: RESTART_CLEARED_MESSAGE, updatedAt: new Date() })
      .where(
        and(
          eq(alarms.deviceId, deviceId),
          isNull(alarms.clearedAt),
          isNotNull(alarms.raisedAt),
          lte(alarms.raisedAt, lastBefore),
        ),
      )
      .returning();
  }

  async acknowledge(alertId: string, ack: Acknowledgement): Promise<AcknowledgeResult> {
    const [updated] = await this.db
      .update(alarms)
      .set({
        acknowledgedAt: new Date(),
        acknowledgedBy: ack.acknowledgedBy,
        acknowledgementReason: ack.reason,
        acknowledgementComment: ack.comment,
        updatedAt: new Date(),
      })
      .where(and(eq(alarms.alertId, alertId), isNull(alarms.acknowledgedAt)))
      .returning();
    if (updated) return { outcome: 'acknowledged', alarm: updated };

    const [existing] = await this.db.select().from(alarms).where(eq(alarms.alertId, alertId)).limit(1);
    return existing ? { outcome: 'already-acknowledged', alarm: existing } : { outcome: 'not-found' };
  }
}
