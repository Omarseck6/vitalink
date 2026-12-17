import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Clock } from '../../core/clock';
import { useErrorNotifier } from '../../core/errors';
import { alarmCondition, formatDuration, SCENARIO_LABEL } from '../../core/format';
import { MonitoringStore, type MonitorView } from '../../core/monitoring.store';
import { IconComponent, type IconName } from '../../shared/icon.component';
import { VitalTileComponent } from './vital-tile.component';

interface Band {
  icon: IconName;
  title: string;
  detail: string;
  aside: string;
}

/** Patient card of the overview: state band (icon + words + color), both parameters, curves. */
@Component({
  selector: 'app-monitor-card',
  imports: [RouterLink, IconComponent, VitalTileComponent],
  template: `
    @let m = monitor();
    @let b = band();
    <article class="card monitor" [attr.data-status]="m.status" [class.acknowledged]="acknowledged()" [attr.aria-labelledby]="'patient-' + m.deviceId">
      <div class="band">
        <app-icon [name]="b.icon" [size]="16" [strokeWidth]="2.4" />
        <span class="band-title">{{ b.title }}</span>
        @if (b.detail) {
          <span class="band-detail">· {{ b.detail }}</span>
        }
        <span class="band-aside num">{{ b.aside }}</span>
      </div>
      <div class="body">
        <div class="identity">
          <div>
            <h2 class="patient" [id]="'patient-' + m.deviceId">{{ m.config.patientId }}</h2>
            <div class="device muted">{{ m.deviceId }} · {{ scenario() }}</div>
          </div>
          @if (m.status === 'stopped') {
            <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="start()">
              <app-icon name="play" [size]="14" /> Démarrer l'envoi
            </button>
          } @else {
            <div class="actions">
              <button type="button" class="btn btn-quiet icon-only" (click)="openSettings.emit(m.deviceId)" [attr.aria-label]="'Réglages de ' + m.config.patientId" title="Réglages">
                <app-icon name="settings" [size]="16" />
              </button>
              <a class="btn btn-quiet" [routerLink]="['/patients', m.deviceId]" [attr.aria-label]="'Ouvrir le détail de ' + m.config.patientId">
                Ouvrir <app-icon name="chevron" [size]="14" />
              </a>
            </div>
          }
        </div>
        <div class="vitals">
          <app-vital-tile [monitor]="m" parameter="spo2" />
          <app-vital-tile [monitor]="m" parameter="temperature" />
        </div>
        <div class="footer muted num">
          @if (m.latest) {
            Séq. {{ m.latest.sequence }} · {{ received() }}
          } @else {
            Aucune mesure reçue
          }
          @if (m.status === 'stopped') {
            <span class="footer-links">
              <button type="button" class="link" (click)="openSettings.emit(m.deviceId)">Réglages</button>
              <a [routerLink]="['/patients', m.deviceId]">Détail</a>
            </span>
          }
        </div>
      </div>
    </article>
  `,
  styleUrl: './monitor-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MonitorCardComponent {
  private readonly clock = inject(Clock);
  private readonly store = inject(MonitoringStore);
  private readonly reportError = useErrorNotifier();

  readonly monitor = input.required<MonitorView>();
  readonly openSettings = output<string>();
  protected readonly busy = signal(false);

  /** Every active alarm has been acknowledged: no more pulsing, someone is on it. */
  protected readonly acknowledged = computed(() => {
    const alarms = this.monitor().activeAlarms;
    return alarms.length > 0 && alarms.every((a) => a.acknowledgement);
  });

  protected readonly scenario = computed(() => {
    const scenario = this.monitor().config.scenario;
    return scenario ? (SCENARIO_LABEL[scenario] ?? scenario) : 'scénario inconnu';
  });

  protected readonly received = computed(() => {
    const seen = this.monitor().lastSeenAt;
    if (seen === null) return 'en attente';
    const age = this.clock.now() - seen;
    return age < 1500 ? 'reçu à l’instant' : `reçu il y a ${formatDuration(age)}`;
  });

  protected readonly band = computed<Band>(() => {
    const m = this.monitor();
    const now = this.clock.now();
    const since = (iso: string | null) => (iso ? formatDuration(now - Date.parse(iso)) : '');
    const first = m.activeAlarms[0];
    switch (m.status) {
      case 'critical': {
        const critical = m.activeAlarms.find((a) => a.type === 'threshold') ?? first;
        const extra = m.activeAlarms.length > 1 ? ` (+${m.activeAlarms.length - 1})` : '';
        return {
          icon: 'alert',
          title: 'Alarme critique',
          detail: alarmCondition(critical) + extra,
          aside: critical.acknowledgement ? 'Acquittée' : since(critical.raisedAt),
        };
      }
      case 'technical':
        return {
          icon: 'probe-off',
          title: 'Alarme technique',
          detail: alarmCondition(first),
          aside: first.acknowledgement ? 'Acquittée' : since(first.raisedAt),
        };
      case 'stale':
        return {
          icon: 'signal-off',
          title: 'Signal perdu',
          detail: 'aucune donnée reçue',
          aside: m.lastSeenAt ? `depuis ${formatDuration(now - m.lastSeenAt)}` : '',
        };
      case 'stopped':
        return { icon: 'pause', title: 'Moniteur arrêté', detail: 'envoi arrêté depuis la console', aside: '' };
      case 'no-data':
        return { icon: 'clock', title: 'En attente de données', detail: '', aside: '' };
      default:
        return { icon: 'check', title: 'Stable', detail: '', aside: '' };
    }
  });

  protected start(): void {
    this.busy.set(true);
    this.store.sendCommand(this.monitor().deviceId, { command: 'start' }).subscribe({
      next: () => this.busy.set(false),
      error: (error: unknown) => {
        this.busy.set(false);
        this.reportError(error);
      },
    });
  }
}
