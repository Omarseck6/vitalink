import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Alarm } from '../../core/api.types';
import { Clock } from '../../core/clock';
import { alarmCondition, formatDuration, formatTime } from '../../core/format';
import { MonitoringStore } from '../../core/monitoring.store';
import { IconComponent } from '../../shared/icon.component';

/** Right column of the overview: what needs a caregiver now, then what just ended. */
@Component({
  selector: 'app-active-alarms',
  imports: [RouterLink, IconComponent],
  template: `
    <section class="card panel" aria-labelledby="active-title">
      <div class="panel-head">
        <h2 id="active-title">Alarmes actives</h2>
        <span class="count num" aria-hidden="true">{{ store.activeAlarms().length }}</span>
      </div>
      @for (a of store.activeAlarms(); track a.alertId) {
        <div class="alarm" [attr.data-type]="a.type" [class.acknowledged]="a.acknowledgement">
          <div class="alarm-text">
            <app-icon [name]="a.type === 'threshold' ? 'alert' : 'probe-off'" [size]="18" [strokeWidth]="2.4" />
            <div>
              <div class="alarm-title">{{ a.type === 'threshold' ? 'Critique' : 'Technique' }} · {{ a.patientId }}</div>
              <div class="alarm-detail">{{ condition(a) }} · depuis <span class="num">{{ since(a) }}</span></div>
              @if (a.acknowledgement; as ack) {
                <div class="ack"><app-icon name="check" [size]="14" /> Acquittée par {{ ack.by }} à {{ time(ack.at) }}</div>
              }
            </div>
          </div>
          <div class="alarm-actions">
            @if (!a.acknowledgement) {
              <button type="button" class="btn" [class.btn-danger]="a.type === 'threshold'" [class.btn-quiet]="a.type !== 'threshold'" (click)="acknowledge.emit(a)">
                Acquitter…
              </button>
            }
            <a class="btn btn-quiet" [routerLink]="['/patients', a.deviceId]">Voir le patient</a>
          </div>
        </div>
      } @empty {
        <p class="empty"><app-icon name="check" [size]="18" /> Aucune alarme en cours.</p>
      }
    </section>

    <section class="card panel" aria-labelledby="cleared-title">
      <h2 id="cleared-title">Terminées récemment</h2>
      @for (a of store.recentlyCleared(); track a.alertId) {
        <div class="cleared">
          <span>{{ a.patientId }} · {{ condition(a) }}</span>
          <span class="num muted">{{ time(a.clearedAt) }}</span>
        </div>
      } @empty {
        <p class="muted small">Aucune alarme terminée récemment.</p>
      }
    </section>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    .panel { padding: 16px; display: flex; flex-direction: column; gap: 10px; }
    .panel-head { display: flex; align-items: center; justify-content: space-between; }
    h2 { font-size: 16px; }
    .count { min-width: 24px; padding: 2px 8px; border-radius: 999px; background: var(--color-bg); font-size: 13px; font-weight: 700; text-align: center; }
    .alarm { display: flex; flex-direction: column; gap: 10px; padding: 12px; border-radius: 10px; }
    .alarm[data-type='threshold'] { background: var(--color-alarm-soft); border: 1px solid #f3c1c1; color: #7f1414; }
    .alarm[data-type='technical'] { background: var(--color-technical-soft); border: 1px solid #f5d9a8; color: #6e3105; }
    .alarm.acknowledged { opacity: 0.85; border-style: dashed; }
    .alarm-text { display: flex; gap: 8px; align-items: flex-start; }
    .alarm-title { font-weight: 700; font-size: 14px; }
    .alarm-detail { font-size: 13px; }
    .ack { display: flex; align-items: center; gap: 4px; margin-top: 4px; font-size: 12px; font-weight: 600; }
    .alarm-actions { display: flex; gap: 8px; }
    .alarm-actions .btn { flex: 1; }
    .empty { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--color-stable); font-weight: 600; font-size: 14px; }
    .cleared { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; }
    .small { margin: 0; font-size: 13px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActiveAlarmsComponent {
  protected readonly store = inject(MonitoringStore);
  private readonly clock = inject(Clock);
  readonly acknowledge = output<Alarm>();

  protected condition = alarmCondition;
  protected time = (iso: string | null) => formatTime(iso, false);
  protected since(a: Alarm): string {
    return a.raisedAt ? formatDuration(this.clock.now() - Date.parse(a.raisedAt)) : '';
  }
}
