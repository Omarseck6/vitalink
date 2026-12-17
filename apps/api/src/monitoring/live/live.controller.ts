import { Controller, Sse, type MessageEvent } from '@nestjs/common';
import { defer, interval, map, merge, of, type Observable } from 'rxjs';
import { MqttService } from '../mqtt/mqtt.service.js';
import { LiveEventsService } from './live-events.js';

const HEARTBEAT_MS = 15_000;

/**
 * Real-time stream for the console, as Server-Sent Events: one-way push is all the
 * console needs (commands go through REST), and browsers reconnect automatically.
 * Event names: vitals, alarm, monitor, broker, restart, heartbeat.
 */
@Controller('stream')
export class LiveController {
  constructor(
    private readonly live: LiveEventsService,
    private readonly mqtt: MqttService,
  ) {}

  @Sse()
  stream(): Observable<MessageEvent> {
    return merge(
      // Current broker state first, so a (re)connected console knows it straight away.
      defer(() => of({ type: 'broker', data: { status: this.mqtt.status } })),
      this.live.events$,
      // Keeps proxies from closing an idle connection and lets the console detect a dead one.
      interval(HEARTBEAT_MS).pipe(map(() => ({ type: 'heartbeat', data: { at: new Date().toISOString() } }))),
    ).pipe(map((event): MessageEvent => ({ type: event.type, data: event.data })));
  }
}
