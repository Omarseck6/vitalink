import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import type { AlarmView, MeasurementView, MonitorConfigView } from '../api/views.js';

export type BrokerStatus = 'connecting' | 'connected' | 'disconnected';

/** Events pushed to the console in real time (Server-Sent Events, see LiveController). */
export type LiveEvent =
  | { type: 'vitals'; data: MeasurementView }
  | { type: 'alarm'; data: AlarmView }
  | { type: 'monitor'; data: MonitorConfigView }
  | { type: 'broker'; data: { status: BrokerStatus } }
  /** The monitor restarted: its sequence went back while time moved forward. */
  | { type: 'restart'; data: { deviceId: string; at: string } };

/**
 * In-process event bus. Events are published only after the data is committed to
 * PostgreSQL, so what the console shows has always been stored.
 */
@Injectable()
export class LiveEventsService {
  private readonly subject = new Subject<LiveEvent>();

  readonly events$: Observable<LiveEvent> = this.subject.asObservable();

  publish(event: LiveEvent): void {
    this.subject.next(event);
  }
}
