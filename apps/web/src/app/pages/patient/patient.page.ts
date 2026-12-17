import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { EMPTY, Subject, catchError, debounceTime, filter, map, merge, of, startWith, switchMap, timer, type Observable } from 'rxjs';
import { ApiService } from '../../core/api.service';
import type { Alarm, CommandLog, Parameter, SequenceGap, Threshold } from '../../core/api.types';
import { Clock } from '../../core/clock';
import { alarmCondition, formatDuration, formatTime, formatValue, formatWithUnit, PARAMETER_LABEL, PARAMETER_UNIT, SCENARIO_LABEL } from '../../core/format';
import { LiveStreamService } from '../../core/live-stream.service';
import type { MonitorStatus } from '../../core/monitor-status';
import { MonitoringStore } from '../../core/monitoring.store';
import { AcknowledgeDialogComponent } from '../../shared/acknowledge-dialog.component';
import { IconComponent, type IconName } from '../../shared/icon.component';
import { MonitorSettingsComponent } from '../../shared/monitor-settings.component';
import { AlarmTimelineComponent } from './alarm-timeline.component';
import {
  firstBreach,
  PERIODS,
  pointsFromBuckets,
  pointsFromSamples,
  stats,
  type ChartPoint,
  type Period,
} from './chart-math';
import { buildJournal } from './journal';
import { VitalChartComponent, type AlarmSpan } from './vital-chart.component';

interface WindowData {
  key: string;
  spo2: ChartPoint[];
  temperature: ChartPoint[];
  /** Live samples newer than this are appended to the server data. */
  until: number;
}

const STATUS_TEXT: Record<MonitorStatus, { label: string; icon: IconName }> = {
  critical: { label: 'Alarme critique', icon: 'alert' },
  technical: { label: 'Alarme technique', icon: 'probe-off' },
  stale: { label: 'Moniteur silencieux', icon: 'signal-off' },
  stopped: { label: 'Envoi arrêté', icon: 'pause' },
  'no-data': { label: 'Aucune donnée', icon: 'info' },
  stable: { label: 'Stable', icon: 'check' },
};

const JOURNAL_PAGE = 25;
const GAPS_WINDOW_MS = 60 * 60_000;

/**
 * Patient detail: two synchronised charts over 1 min / 15 min / 1 h, live or paused,
 * alarm strip, settings with threshold preview on the charts, event journal, acknowledgement.
 */
@Component({
  selector: 'app-patient-page',
  imports: [RouterLink, IconComponent, VitalChartComponent, AlarmTimelineComponent, MonitorSettingsComponent, AcknowledgeDialogComponent],
  templateUrl: './patient.page.html',
  styleUrl: './patient.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PatientPage {
  private readonly store = inject(MonitoringStore);
  private readonly api = inject(ApiService);
  private readonly live = inject(LiveStreamService);
  private readonly clock = inject(Clock);
  private readonly destroyRef = inject(DestroyRef);

  readonly deviceId = input.required<string>();

  protected readonly periods = PERIODS;
  protected readonly parameters: Parameter[] = ['spo2', 'temperature'];
  protected readonly labels = PARAMETER_LABEL;
  protected readonly units = PARAMETER_UNIT;
  protected readonly statusText = STATUS_TEXT;
  protected readonly formatTime = formatTime;
  protected readonly formatDuration = formatDuration;
  protected readonly alarmCondition = alarmCondition;

  protected readonly loadState = this.store.loadState;
  protected readonly monitor = computed(() => this.store.monitors().find((m) => m.deviceId === this.deviceId()) ?? null);
  protected readonly now = this.clock.now;

  // View options
  protected readonly period = signal<Period>(PERIODS[0]);
  protected readonly frozenAt = signal<number | null>(null);
  protected readonly following = computed(() => this.frozenAt() === null);
  protected readonly showZones = signal(true);
  protected readonly showMarkers = signal(true);
  protected readonly cursor = signal<number | null>(null);
  protected readonly preview = signal<Threshold[] | null>(null);
  protected readonly acknowledging = signal<Alarm | null>(null);
  protected readonly journalSize = signal(JOURNAL_PAGE);

  // Server data
  private readonly windowData = signal<WindowData | null>(null);
  protected readonly windowState = signal<'loading' | 'ready' | 'error'>('loading');
  private readonly alarmMap = signal<ReadonlyMap<string, Alarm>>(new Map());
  private readonly commands = signal<CommandLog[]>([]);
  private readonly gaps = signal<{ missingTotal: number; gaps: SequenceGap[] } | null>(null);
  private readonly refreshJournal$ = new Subject<void>();

  protected readonly to = computed(() => {
    const frozen = this.frozenAt();
    if (frozen !== null) return frozen;
    const last = this.monitor()?.history.at(-1)?.t ?? 0;
    return Math.max(last, this.clock.now());
  });
  protected readonly from = computed(() => this.to() - this.period().ms);

  /** Live 1-minute view: the store's own 60 s buffer, no server request needed. */
  private readonly usesLiveBuffer = computed(() => this.following() && this.period().bucketSeconds === null);

  protected readonly points = computed<Record<Parameter, ChartPoint[]>>(() => {
    const history = this.monitor()?.history ?? [];
    const from = this.from();
    if (this.usesLiveBuffer()) {
      return {
        spo2: pointsFromSamples(history, 'spo2').filter((p) => p.t >= from),
        temperature: pointsFromSamples(history, 'temperature').filter((p) => p.t >= from),
      };
    }
    const data = this.windowData();
    if (!data) return { spo2: [], temperature: [] };
    const tail = this.following() ? history.filter((s) => s.t >= data.until) : [];
    return {
      spo2: [...data.spo2.filter((p) => p.t >= from), ...pointsFromSamples(tail, 'spo2')],
      temperature: [...data.temperature.filter((p) => p.t >= from), ...pointsFromSamples(tail, 'temperature')],
    };
  });

  /** Points further apart than this are not joined on the chart. */
  protected readonly gapMs = computed(() => Math.max(1000, (this.period().bucketSeconds ?? 0) * 2500));

  protected readonly alarms = computed(() =>
    [...this.alarmMap().values()].sort((a, b) => Date.parse(b.raisedAt ?? b.clearedAt ?? '') - Date.parse(a.raisedAt ?? a.clearedAt ?? '')),
  );
  protected readonly activeAlarms = computed(() => this.monitor()?.activeAlarms ?? []);

  protected readonly spans = computed<Record<Parameter, AlarmSpan[]>>(() => {
    const result: Record<Parameter, AlarmSpan[]> = { spo2: [], temperature: [] };
    for (const a of this.alarms()) {
      if (!a.raisedAt) continue;
      result[a.parameter].push({
        alertId: a.alertId,
        start: Date.parse(a.raisedAt),
        end: a.clearedAt ? Date.parse(a.clearedAt) : null,
        type: a.type,
        acknowledged: !!a.acknowledgement,
        label: `${a.type === 'threshold' ? 'Alarme critique' : 'Alarme technique'} · ${alarmCondition(a)} · ${formatTime(a.raisedAt)}`,
      });
    }
    return result;
  });

  protected readonly stats = computed(() => {
    const thresholds = this.monitor()?.config.thresholds ?? [];
    const points = this.points();
    return {
      spo2: stats(points.spo2, thresholds, 'spo2'),
      temperature: stats(points.temperature, thresholds, 'temperature'),
    };
  });

  /** "With 88 %, the alarm would have been raised at 14:31:30 instead of 14:30:25." */
  protected readonly previewImpact = computed(() => {
    const draft = this.preview();
    const current = this.monitor()?.config.thresholds ?? [];
    if (!draft) return [];
    const points = this.points();
    return draft
      .filter((d) => !current.some((c) => c.parameter === d.parameter && c.operator === d.operator && c.value === d.value))
      .map((d) => {
        const before = current.find((c) => c.parameter === d.parameter && c.operator === d.operator);
        const series = points[d.parameter];
        const at = (t: number | null) => (t !== null && t === series[0]?.t ? 'dès le début de la période' : `à ${formatTime(t)}`);
        const withDraft = firstBreach(series, d);
        const withCurrent = before ? firstBreach(series, before) : null;
        const value = formatWithUnit(d.parameter, d.value);
        const name = `${PARAMETER_LABEL[d.parameter]} ${d.operator === 'lt' ? '<' : '>'} ${value}`;
        if (withDraft === null) {
          return withCurrent === null
            ? `${name} : aucun dépassement sur la période affichée.`
            : `${name} : l'alarme ne se serait pas déclenchée (actuellement : ${at(withCurrent)}).`;
        }
        if (withCurrent === null) return `${name} : l'alarme se serait déclenchée ${at(withDraft)}.`;
        if (withCurrent === withDraft) return `${name} : l'alarme se serait déclenchée au même moment (${at(withDraft)}).`;
        return withCurrent === series[0]?.t
          ? `${name} : l'alarme se serait déclenchée ${at(withDraft)} ; avec le seuil actuel, elle l'est dès le début de la période.`
          : `${name} : l'alarme se serait déclenchée ${at(withDraft)} au lieu de ${formatTime(withCurrent)}.`;
      });
  });

  protected readonly journal = computed(() => buildJournal(this.alarms(), this.commands(), this.gaps()?.gaps ?? []));
  protected readonly visibleJournal = computed(() => this.journal().slice(0, this.journalSize()));

  protected readonly missingTotal = computed(() => this.gaps()?.missingTotal ?? null);
  protected readonly lastSeenAgo = computed(() => {
    const seen = this.monitor()?.lastSeenAt;
    return seen ? Math.max(0, this.clock.now() - seen) : null;
  });

  protected readonly lastSeenText = computed(() => {
    const ago = this.lastSeenAgo();
    if (ago !== null) return ago < 2000 ? "à l'instant" : `il y a ${formatDuration(ago)}`;
    const latest = this.monitor()?.latest;
    return latest ? `à ${formatTime(latest.measuredAt)}` : 'aucune';
  });

  protected readonly rangeLabel = computed(() => `${formatTime(this.from(), this.period().ms <= 120_000)} – ${formatTime(this.to(), this.period().ms <= 120_000)}`);

  constructor() {
    const title = inject(Title);
    effect(() => title.setTitle(`${this.monitor()?.config.patientId ?? this.deviceId()} · VitaLink`));

    // Chart data: reloaded when the monitor, the period or the paused time changes, and refreshed while live.
    const windowKey = computed(() => ({
      deviceId: this.deviceId(),
      period: this.period(),
      frozenAt: this.frozenAt(),
      live: this.usesLiveBuffer(),
    }));
    toObservable(windowKey)
      .pipe(
        switchMap((key) => {
          if (key.live) {
            this.windowState.set('ready');
            return EMPTY;
          }
          this.windowState.set('loading');
          const refresh = key.frozenAt === null && key.period.refreshMs > 0 ? timer(0, key.period.refreshMs) : of(0);
          return refresh.pipe(switchMap(() => this.loadWindow(key.deviceId, key.period, key.frozenAt ?? Date.now())));
        }),
        takeUntilDestroyed(),
      )
      .subscribe((data) => {
        if (data) {
          this.windowData.set(data);
          this.windowState.set('ready');
        } else if (!this.windowData()) {
          this.windowState.set('error');
        }
      });

    // Journal data: alarms, commands and gaps; reloaded on demand, on reconnection and every 15 s.
    const deviceId$ = toObservable(this.deviceId);
    deviceId$
      .pipe(
        switchMap((deviceId) =>
          merge(this.refreshJournal$.pipe(debounceTime(300)), this.live.reconnected$, timer(15_000, 15_000)).pipe(
            startWith(null),
            switchMap(() => this.loadJournal(deviceId)),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe();

    // Live events of this monitor.
    this.live.events$.pipe(takeUntilDestroyed()).subscribe((event) => {
      const id = this.deviceId();
      if (event.type === 'alarm' && event.data.deviceId === id) {
        this.alarmMap.update((m) => new Map(m).set(event.data.alertId, event.data));
      } else if ((event.type === 'monitor' && event.data.deviceId === id) || (event.type === 'restart' && event.data.deviceId === id)) {
        this.refreshJournal$.next();
      }
    });

    // A new device: start from scratch.
    effect(() => {
      this.deviceId();
      this.frozenAt.set(null);
      this.cursor.set(null);
      this.windowData.set(null);
      this.alarmMap.set(new Map());
      this.journalSize.set(JOURNAL_PAGE);
    });
  }

  private loadWindow(deviceId: string, period: Period, to: number): Observable<WindowData | null> {
    const from = new Date(to - period.ms).toISOString();
    const toIso = new Date(to).toISOString();
    const key = `${deviceId}:${period.id}`;
    const request =
      period.bucketSeconds === null
        ? this.api.measurements(deviceId, { from, to: toIso, limit: 1000 }).pipe(
            map((page) => ({
              key,
              spo2: pointsFromSamples(page.items, 'spo2'),
              temperature: pointsFromSamples(page.items, 'temperature'),
              until: to,
            })),
          )
        : this.api.series(deviceId, { from, to: toIso, bucketSeconds: period.bucketSeconds }).pipe(
            map((series) => {
              // The last bucket is still filling up: it is replaced by the live samples.
              const last = series.buckets.at(-1);
              const until = last ? Date.parse(last.bucketStart) : to;
              const complete = series.buckets.filter((b) => Date.parse(b.bucketStart) < until);
              const size = period.bucketSeconds as number;
              return {
                key,
                spo2: pointsFromBuckets(complete, 'spo2', size),
                temperature: pointsFromBuckets(complete, 'temperature', size),
                until,
              };
            }),
          );
    return request.pipe(catchError(() => of(null)));
  }

  private loadJournal(deviceId: string): Observable<unknown> {
    const to = Date.now();
    return merge(
      this.api.alarms({ deviceId, status: 'all', limit: 200 }).pipe(
        map((page) => {
          const next = new Map<string, Alarm>();
          for (const a of page.items) next.set(a.alertId, a);
          this.alarmMap.set(next);
        }),
        catchError(() => EMPTY),
      ),
      this.api.commands(deviceId).pipe(
        map((commands) => this.commands.set(commands)),
        catchError(() => EMPTY),
      ),
      this.api.gaps(deviceId, { from: new Date(to - GAPS_WINDOW_MS).toISOString(), to: new Date(to).toISOString() }).pipe(
        map((gaps) => this.gaps.set(gaps)),
        catchError(() => EMPTY),
      ),
    );
  }

  protected selectPeriod(period: Period): void {
    this.period.set(period);
    this.cursor.set(null);
  }

  protected toggleLive(): void {
    this.frozenAt.set(this.following() ? this.to() : null);
  }

  protected retry(): void {
    this.store.reload();
  }

  protected acknowledgeClosed(): void {
    this.acknowledging.set(null);
    this.refreshJournal$.next();
  }

  protected since(iso: string | null): string {
    return iso ? formatDuration(this.clock.now() - Date.parse(iso)) : '--';
  }

  protected iso(t: number): string {
    return new Date(t).toISOString();
  }

  protected scenario(name: string | null | undefined): string {
    return name ? (SCENARIO_LABEL[name] ?? name) : '--';
  }

  protected value(parameter: Parameter, value: number | null | undefined): string {
    return formatValue(parameter, value);
  }

  protected percent(share: number): string {
    return `${Math.round(share * 100)} %`;
  }

  protected paramsText(parameters: { spo2: boolean; temperature: boolean }): string {
    const sent = this.parameters.filter((p) => parameters[p]).map((p) => PARAMETER_LABEL[p]);
    return sent.length ? sent.join(' · ') : 'aucun';
  }
}
