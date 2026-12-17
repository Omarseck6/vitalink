import { Injectable, type OnDestroy, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { Alarm, BrokerStatus, Measurement, MonitorConfig } from './api.types';

export type LiveEvent =
  | { type: 'vitals'; data: Measurement }
  | { type: 'alarm'; data: Alarm }
  | { type: 'monitor'; data: MonitorConfig }
  | { type: 'restart'; data: { deviceId: string; at: string } };

/** connecting: first connection; open: receiving; lost: no connection, the browser retries. */
export type StreamState = 'connecting' | 'open' | 'lost';

/** The API sends a heartbeat every 2 s: silence longer than this means the link is dead
 * (through some proxies a dead connection is never closed, so silence is the only signal). */
const SILENCE_LIMIT_MS = 6_000;
const RETRY_DELAY_MS = 2_000;
const STREAM_URL = '/api/stream';
const EVENT_TYPES = ['vitals', 'alarm', 'monitor', 'restart'] as const;

/**
 * Server-Sent Events from GET /api/stream. EventSource reconnects by itself; this service
 * tracks the connection state and tells when a reconnection happened (data may have been
 * missed meanwhile, so the store reloads a snapshot).
 */
@Injectable({ providedIn: 'root' })
export class LiveStreamService implements OnDestroy {
  private source: EventSource | null = null;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private wasLost = false;

  readonly state = signal<StreamState>('connecting');
  readonly broker = signal<BrokerStatus>('connecting');
  readonly events$ = new Subject<LiveEvent>();
  readonly reconnected$ = new Subject<void>();

  connect(): void {
    if (this.source || typeof EventSource === 'undefined') return;
    const source = new EventSource(STREAM_URL);
    this.source = source;
    // Also covers a connection that never opens.
    this.armWatchdog();

    source.onopen = () => {
      this.state.set('open');
      this.armWatchdog();
      if (this.wasLost) {
        this.wasLost = false;
        this.reconnected$.next();
      }
    };
    source.onerror = () => {
      this.markLost();
      // After an HTTP error (e.g. 502 from a proxy while the API is down) EventSource gives up
      // for good: open a new one. Otherwise it retries by itself.
      if (source.readyState === EventSource.CLOSED) this.restart(RETRY_DELAY_MS);
    };

    source.addEventListener('broker', (e) => {
      this.alive();
      this.broker.set((JSON.parse((e as MessageEvent<string>).data) as { status: BrokerStatus }).status);
    });
    source.addEventListener('heartbeat', () => this.alive());
    for (const type of EVENT_TYPES) {
      source.addEventListener(type, (e) => {
        this.alive();
        this.events$.next({ type, data: JSON.parse((e as MessageEvent<string>).data) } as LiveEvent);
      });
    }
  }

  ngOnDestroy(): void {
    clearTimeout(this.watchdog);
    this.source?.close();
    this.source = null;
  }

  private alive(): void {
    if (this.state() !== 'open') this.state.set('open');
    this.armWatchdog();
  }

  private armWatchdog(): void {
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => {
      // Silent connection (e.g. network cut without TCP reset): force a fresh one.
      this.markLost();
      this.restart(0);
    }, SILENCE_LIMIT_MS);
  }

  private restart(delayMs: number): void {
    clearTimeout(this.watchdog);
    this.source?.close();
    this.source = null;
    this.watchdog = setTimeout(() => this.connect(), delayMs);
  }

  private markLost(): void {
    this.state.set('lost');
    this.wasLost = true;
  }
}
