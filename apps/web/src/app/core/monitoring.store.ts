import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, map, of, tap, type Observable } from 'rxjs';
import { ApiService } from './api.service';
import type { AcknowledgeRequest, Alarm, Command, Measurement, Monitor, MonitorConfig } from './api.types';
import { Clock } from './clock';
import { LiveStreamService } from './live-stream.service';
import { compareByUrgency, monitorStatus, type MonitorStatus } from './monitor-status';

/** One point of the 60-second curves. */
export interface Sample {
  t: number;
  spo2: number | null;
  temperature: number | null;
}

interface DeviceState {
  config: MonitorConfig;
  latest: Measurement | null;
  /** Browser time of the last measurement received. */
  lastSeenAt: number | null;
  history: readonly Sample[];
}

export interface MonitorView {
  deviceId: string;
  config: MonitorConfig;
  latest: Measurement | null;
  lastSeenAt: number | null;
  status: MonitorStatus;
  activeAlarms: Alarm[];
  history: readonly Sample[];
}

export const HISTORY_MS = 60_000;
const MAX_SAMPLES = 400;

const toSample = (m: Measurement): Sample => ({
  t: Date.parse(m.measuredAt),
  spo2: m.spo2,
  temperature: m.temperature,
});

/** Critical before technical, then the oldest first (it has been waiting longest). */
function compareAlarms(a: Alarm, b: Alarm): number {
  const rank = (x: Alarm) => (x.type === 'threshold' ? 0 : 1);
  return rank(a) - rank(b) || Date.parse(a.raisedAt ?? '') - Date.parse(b.raisedAt ?? '');
}

/**
 * Live state of the unit: monitors, their latest values and 60 s history, and alarms.
 * Loaded from the REST API, then kept up to date by the SSE stream. After a reconnection
 * the snapshot is reloaded, because events may have been missed meanwhile.
 *
 * Vitals arrive 25 times per second in all: they are buffered and applied once per
 * animation frame, so the screen is updated at most once per frame.
 */
@Injectable({ providedIn: 'root' })
export class MonitoringStore {
  private readonly api = inject(ApiService);
  private readonly live = inject(LiveStreamService);
  private readonly clock = inject(Clock);
  private readonly destroyRef = inject(DestroyRef);

  private readonly devices = signal<ReadonlyMap<string, DeviceState>>(new Map());
  private readonly alarmMap = signal<ReadonlyMap<string, Alarm>>(new Map());
  private pendingVitals: Measurement[] = [];
  private flushScheduled = false;
  private started = false;

  /** loading: first load in progress; ready: data shown; error: first load failed. */
  readonly loadState = signal<'loading' | 'ready' | 'error'>('loading');
  readonly streamState = this.live.state;
  readonly brokerStatus = this.live.broker;

  readonly monitors = computed<MonitorView[]>(() => {
    const now = this.clock.now();
    const active = this.activeAlarms();
    return [...this.devices().values()]
      .map((d) => {
        const alarms = active.filter((a) => a.deviceId === d.config.deviceId);
        return {
          deviceId: d.config.deviceId,
          config: d.config,
          latest: d.latest,
          lastSeenAt: d.lastSeenAt,
          status: monitorStatus(d.config, d.lastSeenAt, alarms, now),
          activeAlarms: alarms,
          history: d.history,
        };
      })
      .sort(compareByUrgency);
  });

  readonly activeAlarms = computed(() => [...this.alarmMap().values()].filter((a) => a.active).sort(compareAlarms));

  /** Alarms that need someone: active and not acknowledged yet. */
  readonly unacknowledgedAlarms = computed(() => this.activeAlarms().filter((a) => !a.acknowledgement));

  readonly recentlyCleared = computed(() =>
    [...this.alarmMap().values()]
      .filter((a) => !a.active && a.clearedAt)
      .sort((a, b) => Date.parse(b.clearedAt ?? '') - Date.parse(a.clearedAt ?? ''))
      .slice(0, 5),
  );

  /** Starts loading and listening; called once by the application shell. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.live.events$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      switch (event.type) {
        case 'vitals':
          this.queueVitals(event.data);
          break;
        case 'alarm':
          this.upsertAlarm(event.data);
          break;
        case 'monitor':
          this.applyConfig(event.data);
          break;
        case 'restart':
          break;
      }
    });
    this.live.reconnected$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.reload());
    this.live.connect();
    this.reload();
  }

  monitor(deviceId: string) {
    return computed(() => this.monitors().find((m) => m.deviceId === deviceId) ?? null);
  }

  /** Reloads monitors, alarms and the last 60 s of every monitor. */
  reload(): void {
    forkJoin({
      monitors: this.api.monitors(),
      active: this.api.alarms({ status: 'active', limit: 200 }),
      cleared: this.api.alarms({ status: 'cleared', limit: 10 }),
    }).subscribe({
      next: ({ monitors, active, cleared }) => {
        this.setSnapshot(monitors, [...active.items, ...cleared.items]);
        this.loadState.set('ready');
        this.loadHistory(monitors.map((m) => m.deviceId));
      },
      error: () => {
        // Keep showing what we have; the first load failing is shown as an error state.
        if (this.loadState() === 'loading') this.loadState.set('error');
      },
    });
  }

  sendCommand(deviceId: string, command: Command): Observable<MonitorConfig> {
    return this.api.sendCommand(deviceId, command).pipe(tap((config) => this.applyConfig(config)));
  }

  acknowledge(alertId: string, request: AcknowledgeRequest): Observable<Alarm> {
    return this.api.acknowledge(alertId, request).pipe(tap((alarm) => this.upsertAlarm(alarm)));
  }

  private setSnapshot(monitors: Monitor[], alarms: Alarm[]): void {
    const now = Date.now();
    const previous = this.devices();
    const next = new Map<string, DeviceState>();
    for (const m of monitors) {
      const { latest, activeAlarms: _active, ...config } = m;
      const old = previous.get(m.deviceId);
      next.set(m.deviceId, {
        config,
        latest: latest ?? old?.latest ?? null,
        // A snapshot value is only "fresh" if the server received it a moment ago.
        lastSeenAt: old?.lastSeenAt ?? (latest && now - Date.parse(latest.receivedAt) < 3000 ? now : null),
        history: old?.history ?? [],
      });
    }
    this.devices.set(next);
    const alarmMap = new Map<string, Alarm>();
    for (const a of alarms) alarmMap.set(a.alertId, a);
    for (const m of monitors) for (const a of m.activeAlarms) alarmMap.set(a.alertId, a);
    this.alarmMap.set(alarmMap);
  }

  private loadHistory(deviceIds: string[]): void {
    const from = new Date(Date.now() - HISTORY_MS).toISOString();
    forkJoin(
      deviceIds.map((id) =>
        this.api.measurements(id, { from, limit: MAX_SAMPLES }).pipe(
          map((page) => ({ id, samples: page.items.map(toSample) })),
          catchError(() => of({ id, samples: [] as Sample[] })),
        ),
      ),
    ).subscribe((results) => {
      this.devices.update((devices) => {
        const next = new Map(devices);
        for (const { id, samples } of results) {
          const device = next.get(id);
          if (!device) continue;
          // Merge with live samples received while the request was running.
          const lastLoaded = samples.at(-1)?.t ?? 0;
          const merged = [...samples, ...device.history.filter((s) => s.t > lastLoaded)];
          next.set(id, { ...device, history: trimHistory(merged) });
        }
        return next;
      });
    });
  }

  private queueVitals(measurement: Measurement): void {
    this.pendingVitals.push(measurement);
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    const schedule = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb: () => void) => setTimeout(cb, 16);
    schedule(() => this.flushVitals());
  }

  private flushVitals(): void {
    this.flushScheduled = false;
    const batch = this.pendingVitals;
    this.pendingVitals = [];
    const now = Date.now();
    this.devices.update((devices) => {
      const next = new Map(devices);
      for (const m of batch) {
        const device = next.get(m.deviceId);
        if (!device) {
          // A monitor seen for the first time: its configuration comes with the next reload.
          continue;
        }
        const isNewer = !device.latest || Date.parse(m.measuredAt) >= Date.parse(device.latest.measuredAt);
        next.set(m.deviceId, {
          ...device,
          latest: isNewer ? m : device.latest,
          lastSeenAt: now,
          history: trimHistory([...device.history, toSample(m)]),
        });
      }
      return next;
    });
    if (batch.some((m) => !this.devices().has(m.deviceId))) this.reload();
  }

  private upsertAlarm(alarm: Alarm): void {
    this.alarmMap.update((alarms) => new Map(alarms).set(alarm.alertId, alarm));
  }

  private applyConfig(config: MonitorConfig): void {
    this.devices.update((devices) => {
      const device = devices.get(config.deviceId);
      if (!device) return devices;
      return new Map(devices).set(config.deviceId, { ...device, config });
    });
  }
}

/** Keeps the last 60 s (by measurement time), oldest first. */
function trimHistory(samples: Sample[]): Sample[] {
  const newest = samples.at(-1)?.t ?? 0;
  const kept = samples.filter((s) => s.t > newest - HISTORY_MS);
  return kept.length > MAX_SAMPLES ? kept.slice(-MAX_SAMPLES) : kept;
}
