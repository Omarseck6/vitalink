import { Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { LiveEventsService } from '../live/live-events.js';
import { AlarmsRepository, type AlarmCursor } from '../persistence/alarms.repository.js';
import { AcknowledgeAlarmBody, AlarmsQuery, decodeCursor, encodeCursor } from './dto.js';
import { toAlarmView } from './views.js';

function toAlarmCursor(value: unknown): AlarmCursor | null {
  const v = value as { t?: unknown; id?: unknown };
  if (typeof v?.t !== 'string' || typeof v.id !== 'string' || Number.isNaN(Date.parse(v.t))) return null;
  return { sortAt: new Date(v.t), alertId: v.id };
}

@Controller('alarms')
export class AlarmsController {
  constructor(
    private readonly alarms: AlarmsRepository,
    private readonly live: LiveEventsService,
  ) {}

  /** Active and past alarms, newest first, paginated with `nextCursor`. */
  @Get()
  async list(@Query() query: AlarmsQuery) {
    const page = await this.alarms.find({
      status: query.status ?? 'all',
      deviceId: query.deviceId,
      limit: query.limit ?? 100,
      cursor: decodeCursor(query.cursor, toAlarmCursor),
    });
    return {
      items: page.items.map(toAlarmView),
      nextCursor: page.nextCursor
        ? encodeCursor({ t: page.nextCursor.sortAt.toISOString(), id: page.nextCursor.alertId })
        : null,
    };
  }

  /** Acknowledgement by a caregiver: who, when (server time) and a mandatory reason. */
  @Post(':alertId/acknowledgement')
  async acknowledge(@Param('alertId') alertId: string, @Body() body: AcknowledgeAlarmBody) {
    const result = await this.alarms.acknowledge(alertId, {
      acknowledgedBy: body.acknowledgedBy.trim(),
      reason: body.reason.trim(),
      comment: body.comment?.trim() || null,
    });
    if (result.outcome === 'not-found') throw new NotFoundException('Alarme introuvable.');
    if (result.outcome === 'already-acknowledged') throw new ConflictException('Alarme déjà acquittée.');
    const view = toAlarmView(result.alarm);
    this.live.publish({ type: 'alarm', data: view });
    return view;
  }
}
