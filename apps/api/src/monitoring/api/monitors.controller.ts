import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { parseCommand } from '../messages/command.js';
import { MeasurementsRepository, type MeasurementCursor } from '../persistence/measurements.repository.js';
import { MonitorsRepository } from '../persistence/monitors.repository.js';
import { decodeCursor, encodeCursor, MeasurementsQuery, SeriesQuery, timeRange } from './dto.js';
import { MonitorsService } from './monitors.service.js';
import { toMeasurementView } from './views.js';

const FIFTEEN_MINUTES = 15 * 60_000;
const MAX_SERIES_BUCKETS = 5_000;

function toMeasurementCursor(value: unknown): MeasurementCursor | null {
  const v = value as { t?: unknown; s?: unknown };
  if (typeof v?.t !== 'string' || !Number.isInteger(v.s) || Number.isNaN(Date.parse(v.t))) return null;
  return { measuredAt: new Date(v.t), sequence: v.s as number };
}

@Controller('monitors')
export class MonitorsController {
  constructor(
    private readonly service: MonitorsService,
    private readonly measurements: MeasurementsRepository,
    private readonly monitors: MonitorsRepository,
  ) {}

  @Get()
  list() {
    return this.service.list();
  }

  @Get(':deviceId')
  get(@Param('deviceId') deviceId: string) {
    return this.service.get(deviceId);
  }

  /** Raw measurements of a period, oldest first, paginated with `nextCursor`. */
  @Get(':deviceId/measurements')
  async measurementsPage(@Param('deviceId') deviceId: string, @Query() query: MeasurementsQuery) {
    await this.service.get(deviceId); // 404 for an unknown monitor
    const range = timeRange(query.from, query.to, FIFTEEN_MINUTES);
    const cursor = decodeCursor(query.cursor, toMeasurementCursor);
    const page = await this.measurements.page(deviceId, range.from, range.to, query.limit ?? 500, cursor);
    return {
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      items: page.items.map(toMeasurementView),
      nextCursor: page.nextCursor
        ? encodeCursor({ t: page.nextCursor.measuredAt.toISOString(), s: page.nextCursor.sequence })
        : null,
    };
  }

  /** Min / average / max per bucket, for charts over long periods. */
  @Get(':deviceId/series')
  async series(@Param('deviceId') deviceId: string, @Query() query: SeriesQuery) {
    await this.service.get(deviceId);
    const range = timeRange(query.from, query.to, FIFTEEN_MINUTES);
    const bucketSeconds = query.bucketSeconds ?? 1;
    if ((range.to.getTime() - range.from.getTime()) / 1000 / bucketSeconds > MAX_SERIES_BUCKETS) {
      throw new BadRequestException('Too many buckets: increase bucketSeconds');
    }
    const buckets = await this.measurements.series(deviceId, range.from, range.to, bucketSeconds);
    return {
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      bucketSeconds,
      buckets: buckets.map((b) => ({ ...b, bucketStart: b.bucketStart.toISOString() })),
    };
  }

  /** Messages lost between stored measurements, detected from the sequence numbers. */
  @Get(':deviceId/gaps')
  async gaps(@Param('deviceId') deviceId: string, @Query() query: SeriesQuery) {
    await this.service.get(deviceId);
    const range = timeRange(query.from, query.to, FIFTEEN_MINUTES);
    const gaps = await this.measurements.gaps(deviceId, range.from, range.to);
    return {
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      missingTotal: gaps.reduce((sum, g) => sum + g.missing, 0),
      gaps: gaps.map((g) => ({ ...g, lastBefore: g.lastBefore.toISOString(), firstAfter: g.firstAfter.toISOString() })),
    };
  }

  /** Latest commands sent to the monitor (who changed what, for the event journal). */
  @Get(':deviceId/commands')
  async commands(@Param('deviceId') deviceId: string) {
    await this.service.get(deviceId);
    const rows = await this.monitors.listCommands(deviceId, 50);
    return rows.map((r) => ({ id: r.id, command: r.payload, status: r.status, createdAt: r.createdAt.toISOString() }));
  }

  /** Sends a command (start, stop, set-parameters, set-threshold, remove-threshold, set-scenario). */
  @Post(':deviceId/commands')
  @HttpCode(202)
  sendCommand(@Param('deviceId') deviceId: string, @Body() body: unknown) {
    const command = parseCommand(body);
    if (!command) throw new BadRequestException('Invalid command');
    return this.service.sendCommand(deviceId, command);
  }
}
