import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Parameter } from '../../core/api.types';
import { formatTime, formatValue, PARAMETER_LABEL, PARAMETER_UNIT } from '../../core/format';
import type { MonitorView } from '../../core/monitoring.store';
import { parameterStatus, thresholdsOf } from '../../core/monitor-status';
import { IconComponent } from '../../shared/icon.component';
import { SparklineComponent } from '../../shared/sparkline.component';

/** One parameter of a patient card: value, state in words, 60 s curve. */
@Component({
  selector: 'app-vital-tile',
  imports: [IconComponent, SparklineComponent],
  template: `
    <div class="tile" [attr.data-state]="state()">
      <div class="head">
        <span class="lbl">{{ label() }}</span>
        @switch (state()) {
          @case ('alarm') { <span class="flag"><app-icon name="alert" [size]="14" />Alarme</span> }
          @case ('disconnected') { <span class="flag"><app-icon name="probe-off" [size]="14" />Capteur</span> }
        }
      </div>
      <div class="value num">
        {{ shownValue() }}<span class="unit">&nbsp;{{ unit() }}</span>
      </div>
      <div class="sub">{{ subtitle() }}</div>
      @if (showCurve()) {
        <app-sparkline
          [samples]="monitor().history"
          [parameter]="parameter()"
          [low]="limits().low"
          [high]="limits().high"
        />
      }
    </div>
  `,
  styles: `
    .tile {
      display: flex;
      flex-direction: column;
      gap: 2px;
      height: 100%;
      padding: 10px 12px;
      border-radius: 10px;
      background: var(--color-bg);
      border: 1px solid transparent;
    }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 18px; }
    .flag { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 700; }
    .value { font-size: 40px; font-weight: 700; line-height: 1.05; letter-spacing: -0.01em; }
    .unit { font-size: 16px; font-weight: 600; }
    .sub { font-size: 12px; color: var(--color-text-muted); min-height: 16px; margin-bottom: 6px; }

    [data-state='alarm'] {
      background: var(--color-alarm-soft);
      border-color: #f3c1c1;
      .lbl, .flag, .sub { color: #9f1f1f; }
      .value { color: #b71c1c; }
    }
    [data-state='disconnected'] {
      background: repeating-linear-gradient(135deg, #fef3e2 0 8px, #fdf8ef 8px 16px);
      border-color: #f5d9a8;
      .lbl, .flag, .sub, .value { color: #8a3e06; }
    }
    [data-state='disabled'], [data-state='frozen'] {
      background: transparent;
      border: 1px dashed #c3ccd8;
      color: var(--color-stopped);
      .lbl, .sub { color: var(--color-stopped); }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VitalTileComponent {
  readonly monitor = input.required<MonitorView>();
  readonly parameter = input.required<Parameter>();

  protected readonly label = computed(() => PARAMETER_LABEL[this.parameter()]);
  protected readonly unit = computed(() => PARAMETER_UNIT[this.parameter()]);
  protected readonly limits = computed(() => thresholdsOf(this.parameter(), this.monitor().config.thresholds));

  /** frozen: no live data (monitor stopped, signal lost): the last value is shown as history. */
  protected readonly state = computed(() => {
    const m = this.monitor();
    if (m.status === 'stopped' || m.status === 'stale' || m.status === 'no-data') {
      return m.config.parameters[this.parameter()] ? 'frozen' : 'disabled';
    }
    return parameterStatus(this.parameter(), m.config, m.latest, m.activeAlarms);
  });

  protected readonly shownValue = computed(() => {
    const state = this.state();
    if (state === 'frozen' || state === 'disabled') return '--';
    return formatValue(this.parameter(), this.monitor().latest?.[this.parameter()]);
  });

  protected readonly showCurve = computed(() => this.state() !== 'disabled');

  protected readonly subtitle = computed(() => {
    const parameter = this.parameter();
    const m = this.monitor();
    switch (this.state()) {
      case 'disabled':
        return 'Paramètre non transmis';
      case 'disconnected':
        return 'Capteur déconnecté · aucune mesure';
      case 'frozen': {
        const last = m.latest?.[parameter];
        return last === null || last === undefined || !m.latest
          ? 'Aucune mesure reçue'
          : `Dernière : ${formatValue(parameter, last)} ${PARAMETER_UNIT[parameter]} à ${formatTime(m.latest.measuredAt, false)}`;
      }
      default: {
        const { low, high } = this.limits();
        const unit = PARAMETER_UNIT[parameter];
        if (low !== null && high !== null) return `Seuils ${formatValue(parameter, low)} – ${formatValue(parameter, high)} ${unit}`;
        if (low !== null) return `Seuil < ${formatValue(parameter, low)} ${unit}`;
        if (high !== null) return `Seuil > ${formatValue(parameter, high)} ${unit}`;
        return 'Aucun seuil';
      }
    }
  });
}
