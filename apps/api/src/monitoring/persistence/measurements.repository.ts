import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, lt, or, sql } from 'drizzle-orm';
import type { VitalsMessage } from '@starter/contracts';
import { DATABASE, type Database } from '../../database/database.js';
import { measurements, type MeasurementRow } from '../../database/schema.js';

export interface MeasurementCursor {
  measuredAt: Date;
  sequence: number;
}

export interface MeasurementPage {
  items: MeasurementRow[];
  nextCursor: MeasurementCursor | null;
}

export interface SeriesBucket {
  bucketStart: Date;
  count: number;
  spo2Min: number | null;
  spo2Avg: number | null;
  spo2Max: number | null;
  temperatureMin: number | null;
  temperatureAvg: number | null;
  temperatureMax: number | null;
}

/** Messages that never reached us, between two stored measurements of a monitor. */
export interface SequenceGap {
  /** gap: sequence jumped forward; restart: the monitor restarted, sequence started again. */
  kind: 'gap' | 'restart';
  afterSequence: number;
  beforeSequence: number;
  lastBefore: Date;
  firstAfter: Date;
  missing: number;
}

@Injectable()
export class MeasurementsRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Stores a vitals message. Returns the stored row, or null when the same message
   * (device, timestamp, sequence) was already stored: redeliveries are harmless.
   */
  async insert(message: VitalsMessage): Promise<MeasurementRow | null> {
    const rows = await this.db
      .insert(measurements)
      .values({
        deviceId: message.deviceId,
        patientId: message.patientId,
        sequence: message.sequence,
        measuredAt: new Date(message.timestamp),
        scenario: message.scenario,
        spo2: message.spo2?.value ?? null,
        temperature: message.temperature?.value ?? null,
      })
      .onConflictDoNothing()
      .returning();
    return rows[0] ?? null;
  }

  /** Latest measurement of a monitor: a backward scan of the unique index, one row read. */
  async latest(deviceId: string): Promise<MeasurementRow | null> {
    const rows = await this.db
      .select()
      .from(measurements)
      .where(eq(measurements.deviceId, deviceId))
      .orderBy(desc(measurements.measuredAt), desc(measurements.sequence))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Measurements of a monitor in [from, to), oldest first, keyset-paginated. */
  async page(
    deviceId: string,
    from: Date,
    to: Date,
    limit: number,
    cursor: MeasurementCursor | null,
  ): Promise<MeasurementPage> {
    const afterCursor = cursor
      ? or(
          gt(measurements.measuredAt, cursor.measuredAt),
          and(eq(measurements.measuredAt, cursor.measuredAt), gt(measurements.sequence, cursor.sequence)),
        )
      : undefined;
    const rows = await this.db
      .select()
      .from(measurements)
      .where(
        and(
          eq(measurements.deviceId, deviceId),
          gte(measurements.measuredAt, from),
          lt(measurements.measuredAt, to),
          afterCursor,
        ),
      )
      .orderBy(asc(measurements.measuredAt), asc(measurements.sequence))
      .limit(limit + 1);

    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor: rows.length > limit && last ? { measuredAt: last.measuredAt, sequence: last.sequence } : null,
    };
  }

  /**
   * Min / average / max per time bucket, for charts over long periods
   * (1 h = 18 000 measurements per monitor, far more points than pixels).
   */
  async series(deviceId: string, from: Date, to: Date, bucketSeconds: number): Promise<SeriesBucket[]> {
    const bucket = sql<Date>`date_bin(make_interval(secs => ${bucketSeconds}), ${measurements.measuredAt}, timestamptz '2000-01-01')`;
    const rows = await this.db
      .select({
        bucketStart: bucket,
        count: sql<number>`count(*)::int`,
        spo2Min: sql<number | null>`min(${measurements.spo2})`,
        spo2Avg: sql<number | null>`avg(${measurements.spo2})`,
        spo2Max: sql<number | null>`max(${measurements.spo2})`,
        temperatureMin: sql<number | null>`min(${measurements.temperature})`,
        temperatureAvg: sql<number | null>`avg(${measurements.temperature})`,
        temperatureMax: sql<number | null>`max(${measurements.temperature})`,
      })
      .from(measurements)
      .where(
        and(eq(measurements.deviceId, deviceId), gte(measurements.measuredAt, from), lt(measurements.measuredAt, to)),
      )
      // By position: repeating the expression would bind new parameters that PostgreSQL
      // does not recognise as the same GROUP BY expression.
      .groupBy(sql`1`)
      .orderBy(sql`1`);

    return rows.map((r) => ({
      ...r,
      bucketStart: new Date(r.bucketStart),
      spo2Avg: r.spo2Avg === null ? null : Number(r.spo2Avg),
      temperatureAvg: r.temperatureAvg === null ? null : Number(r.temperatureAvg),
    }));
  }

  /**
   * Missing messages in [from, to), found from the sequence numbers (+1 per message).
   * After a restart the sequence starts again at 1: a first value above 1 means messages
   * sent before we received any were lost.
   */
  async gaps(deviceId: string, from: Date, to: Date): Promise<SequenceGap[]> {
    const order = sql`order by ${measurements.measuredAt}, ${measurements.sequence}`;
    const ordered = this.db
      .select({
        sequence: measurements.sequence,
        measuredAt: measurements.measuredAt,
        prevSequence: sql<number>`lag(${measurements.sequence}) over (${order})`.as('prev_sequence'),
        prevAt: sql<string>`lag(${measurements.measuredAt}) over (${order})`.as('prev_at'),
      })
      .from(measurements)
      .where(and(eq(measurements.deviceId, deviceId), gte(measurements.measuredAt, from), lt(measurements.measuredAt, to)))
      .as('ordered');

    const rows = await this.db
      .select()
      .from(ordered)
      .where(sql`${ordered.prevSequence} is not null and ${ordered.sequence} <> ${ordered.prevSequence} + 1`)
      .orderBy(ordered.measuredAt);

    return rows
      .map((r): SequenceGap => {
        const restart = r.sequence <= r.prevSequence;
        return {
          kind: restart ? 'restart' : 'gap',
          afterSequence: r.prevSequence,
          beforeSequence: r.sequence,
          lastBefore: new Date(r.prevAt),
          firstAfter: new Date(r.measuredAt),
          missing: restart ? r.sequence - 1 : r.sequence - r.prevSequence - 1,
        };
      })
      .filter((g) => g.kind === 'restart' || g.missing > 0);
  }
}
