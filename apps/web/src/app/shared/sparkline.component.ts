import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Parameter } from '../core/api.types';
import { formatValue, PARAMETER_LABEL } from '../core/format';
import { HISTORY_MS, type Sample } from '../core/monitoring.store';

const WIDTH = 240;
const HEIGHT = 40;

/** 60-second curve of one parameter, with its thresholds as dashed lines. */
@Component({
  selector: 'app-sparkline',
  template: `
    <svg
      [attr.viewBox]="'0 0 ' + width + ' ' + height"
      preserveAspectRatio="none"
      role="img"
      [attr.aria-label]="description()"
    >
      @for (y of thresholdLines(); track $index) {
        <line x1="0" [attr.x2]="width" [attr.y1]="y" [attr.y2]="y" class="threshold" />
      }
      <path [attr.d]="path()" class="line" [class.temperature]="parameter() === 'temperature'" />
    </svg>
  `,
  styles: `
    :host { display: block; }
    svg { display: block; width: 100%; height: 40px; overflow: visible; }
    .line { fill: none; stroke: var(--color-chart-spo2); stroke-width: 2; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
    .line.temperature { stroke: var(--color-chart-temperature); }
    .threshold { stroke: var(--color-chart-threshold); stroke-width: 1; stroke-dasharray: 4 3; vector-effect: non-scaling-stroke; opacity: 0.8; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SparklineComponent {
  readonly samples = input.required<readonly Sample[]>();
  readonly parameter = input.required<Parameter>();
  readonly low = input<number | null>(null);
  readonly high = input<number | null>(null);

  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;

  private readonly scale = computed(() => {
    const parameter = this.parameter();
    const values = this.samples()
      .map((s) => s[parameter])
      .filter((v): v is number => v !== null);
    const limits = [this.low(), this.high()].filter((v): v is number => v !== null);
    // Thresholds stay visible only when close to the values, so the curve keeps its detail.
    const near = limits.filter((l) => values.length === 0 || (l > Math.min(...values) - 5 && l < Math.max(...values) + 5));
    const all = [...values, ...near];
    if (all.length === 0) return null;
    const minSpan = parameter === 'spo2' ? 4 : 1;
    let min = Math.min(...all);
    let max = Math.max(...all);
    if (max - min < minSpan) {
      const middle = (max + min) / 2;
      min = middle - minSpan / 2;
      max = middle + minSpan / 2;
    }
    const padding = (max - min) * 0.12;
    return { min: min - padding, max: max + padding, near };
  });

  private y(value: number): number {
    const s = this.scale();
    if (!s) return HEIGHT / 2;
    return HEIGHT - ((value - s.min) / (s.max - s.min)) * HEIGHT;
  }

  protected readonly thresholdLines = computed(() => (this.scale()?.near ?? []).map((v) => this.y(v)));

  /** Line broken where values are missing (sensor disconnected, parameter disabled). */
  protected readonly path = computed(() => {
    const samples = this.samples();
    const parameter = this.parameter();
    const end = samples.at(-1)?.t ?? 0;
    const start = end - HISTORY_MS;
    let d = '';
    let drawing = false;
    let previousT = -Infinity;
    for (const s of samples) {
      const value = s[parameter];
      // A hole in the data (no message for over 1 s) is shown as a hole, not as a straight line.
      if (value === null || s.t - previousT > 1000) drawing = false;
      previousT = s.t;
      if (value === null) continue;
      const x = ((s.t - start) / HISTORY_MS) * WIDTH;
      d += `${drawing ? 'L' : 'M'}${x.toFixed(1)} ${this.y(value).toFixed(1)}`;
      drawing = true;
    }
    return d;
  });

  protected readonly description = computed(() => {
    const parameter = this.parameter();
    const values = this.samples()
      .map((s) => s[parameter])
      .filter((v): v is number => v !== null);
    const label = `${PARAMETER_LABEL[parameter]} sur 60 secondes`;
    if (values.length === 0) return `${label} : aucune mesure`;
    return `${label} : de ${formatValue(parameter, Math.min(...values))} à ${formatValue(parameter, Math.max(...values))}`;
  });
}
