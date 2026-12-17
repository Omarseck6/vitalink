import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type { Parameter, Threshold } from '../../core/api.types';
import { formatTime, formatValue, PARAMETER_LABEL, PARAMETER_UNIT } from '../../core/format';
import { nearestIndex, niceTicks, timeTicks, type ChartPoint } from './chart-math';

/** An alarm drawn on the chart: from its start to its end (null: still active). */
export interface AlarmSpan {
  alertId: string;
  start: number;
  end: number | null;
  type: 'threshold' | 'technical';
  acknowledged: boolean;
  label: string;
}

const MARGIN = { top: 14, right: 12, bottom: 24, left: 44 };

/**
 * Detail chart of one parameter. Hand-made SVG: threshold zones and lines, draft thresholds
 * (dotted, "Aperçu"), alarm bands and markers, min/max band of each time bucket, and a cursor
 * shared with the other charts (mouse or keyboard: arrows, Home/End, Escape).
 */
@Component({
  selector: 'app-vital-chart',
  templateUrl: './vital-chart.component.html',
  styleUrl: './vital-chart.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'onKey($event)' },
})
export class VitalChartComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly parameter = input.required<Parameter>();
  readonly points = input.required<readonly ChartPoint[]>();
  readonly from = input.required<number>();
  readonly to = input.required<number>();
  readonly thresholds = input<readonly Threshold[]>([]);
  readonly preview = input<readonly Threshold[] | null>(null);
  readonly alarms = input<readonly AlarmSpan[]>([]);
  readonly showZones = input(true);
  readonly showMarkers = input(true);
  /** Points further apart than this are not joined (missing data). */
  readonly gapMs = input(1000);
  readonly height = input(210);
  readonly cursor = input<number | null>(null);
  readonly cursorChange = output<number | null>();

  protected readonly width = signal(600);
  protected readonly margin = MARGIN;

  constructor() {
    const observer = new ResizeObserver(([entry]) => this.width.set(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(this.host.nativeElement);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  protected readonly label = computed(() => PARAMETER_LABEL[this.parameter()]);
  protected readonly unit = computed(() => PARAMETER_UNIT[this.parameter()]);
  protected readonly plotWidth = computed(() => this.width() - MARGIN.left - MARGIN.right);
  protected readonly plotHeight = computed(() => this.height() - MARGIN.top - MARGIN.bottom);

  private readonly own = computed(() => this.thresholds().filter((t) => t.parameter === this.parameter()));
  private readonly ownPreview = computed(() => (this.preview() ?? []).filter((t) => t.parameter === this.parameter()));

  /** Value range: the data, plus the thresholds when they are close enough to be useful. */
  private readonly domain = computed(() => {
    const parameter = this.parameter();
    const values = this.points().flatMap((p) => [p.min, p.max]);
    const lo = values.length ? Math.min(...values) : parameter === 'spo2' ? 90 : 36;
    const hi = values.length ? Math.max(...values) : parameter === 'spo2' ? 100 : 38;
    const reach = parameter === 'spo2' ? 8 : 2;
    const limits = [...this.own(), ...this.ownPreview()].map((t) => t.value).filter((v) => v > lo - reach && v < hi + reach);
    let min = Math.min(lo, ...limits);
    let max = Math.max(hi, ...limits);
    const minSpan = parameter === 'spo2' ? 6 : 1.5;
    if (max - min < minSpan) {
      const mid = (max + min) / 2;
      min = mid - minSpan / 2;
      max = mid + minSpan / 2;
    }
    const pad = (max - min) * 0.1;
    return { min: min - pad, max: max + pad };
  });

  protected x(t: number): number {
    return MARGIN.left + ((t - this.from()) / (this.to() - this.from())) * this.plotWidth();
  }

  protected y(v: number): number {
    const { min, max } = this.domain();
    return MARGIN.top + (1 - (v - min) / (max - min)) * this.plotHeight();
  }

  protected readonly yTicks = computed(() => {
    const { min, max } = this.domain();
    return niceTicks(min, max).map((v) => ({ y: this.y(v), label: formatValue(this.parameter(), v) }));
  });

  protected readonly xTicks = computed(() =>
    timeTicks(this.from(), this.to()).map((t) => ({
      x: this.x(t),
      label: formatTime(t, this.to() - this.from() <= 120_000),
    })),
  );

  /** Average line and min/max band, broken where data is missing. */
  protected readonly paths = computed(() => {
    const points = this.points();
    const gap = this.gapMs();
    let line = '';
    let band = '';
    let segment: ChartPoint[] = [];
    const flush = () => {
      if (segment.length === 0) return;
      line += segment.map((p, i) => `${i ? 'L' : 'M'}${this.x(p.t).toFixed(1)} ${this.y(p.value).toFixed(1)}`).join('');
      if (segment.some((p) => p.max - p.min > 0)) {
        const top = segment.map((p, i) => `${i ? 'L' : 'M'}${this.x(p.t).toFixed(1)} ${this.y(p.max).toFixed(1)}`).join('');
        const bottom = [...segment].reverse().map((p) => `L${this.x(p.t).toFixed(1)} ${this.y(p.min).toFixed(1)}`).join('');
        band += `${top}${bottom}Z`;
      }
      segment = [];
    };
    for (const p of points) {
      const previous = segment.at(-1);
      if (previous && p.t - previous.t > gap) flush();
      segment.push(p);
    }
    flush();
    return { line, band };
  });

  protected readonly thresholdShapes = computed(() => {
    const top = MARGIN.top;
    const bottom = MARGIN.top + this.plotHeight();
    return this.own().map((t) => {
      const y = Math.min(bottom, Math.max(top, this.y(t.value)));
      return {
        y,
        zoneY: t.operator === 'lt' ? y : top,
        zoneHeight: t.operator === 'lt' ? bottom - y : y - top,
        label: `Seuil ${t.operator === 'lt' ? '<' : '>'} ${formatValue(t.parameter, t.value)} ${PARAMETER_UNIT[t.parameter]}`,
        labelY: t.operator === 'lt' ? y - 5 : y + 13,
      };
    });
  });

  protected readonly previewShapes = computed(() =>
    this.ownPreview()
      .filter((p) => !this.own().some((t) => t.operator === p.operator && t.value === p.value))
      .map((t) => {
        const y = this.y(t.value);
        return {
          y,
          label: `Aperçu ${t.operator === 'lt' ? '<' : '>'} ${formatValue(t.parameter, t.value)} ${PARAMETER_UNIT[t.parameter]}`,
          labelY: t.operator === 'lt' ? y + 13 : y - 5,
        };
      }),
  );

  protected readonly alarmShapes = computed(() => {
    const left = MARGIN.left;
    const right = MARGIN.left + this.plotWidth();
    return this.alarms()
      .filter((a) => (a.end ?? this.to()) >= this.from() && a.start <= this.to())
      .map((a) => {
        const x1 = Math.max(left, this.x(a.start));
        const x2 = Math.min(right, this.x(a.end ?? this.to()));
        return { ...a, x1, width: Math.max(2, x2 - x1), markerVisible: a.start >= this.from() };
      });
  });

  protected readonly cursorView = computed(() => {
    const t = this.cursor();
    const points = this.points();
    if (t === null || t < this.from() || t > this.to()) return null;
    const x = this.x(t);
    const index = nearestIndex(points, t);
    const point = index >= 0 && Math.abs(points[index].t - t) <= Math.max(this.gapMs(), 2000) ? points[index] : null;
    const alarm = this.alarms().find((a) => t >= a.start && t <= (a.end ?? this.to()));
    const lines = [
      `${formatTime(point?.t ?? t)} · ${this.label()} ${point ? `${formatValue(this.parameter(), point.value)} ${this.unit()}` : 'aucune mesure'}`,
    ];
    if (point && point.max - point.min > 0) {
      lines.push(`min ${formatValue(this.parameter(), point.min)} · max ${formatValue(this.parameter(), point.max)}`);
    }
    if (alarm) lines.push(alarm.type === 'threshold' ? 'Alarme critique active' : 'Alarme technique active');
    const boxWidth = Math.max(...lines.map((l) => l.length)) * 6.6 + 20;
    const flip = x + 12 + boxWidth > this.width() - MARGIN.right;
    return {
      x,
      dotY: point ? this.y(point.value) : null,
      lines,
      boxX: flip ? x - 12 - boxWidth : x + 12,
      boxWidth,
      boxHeight: lines.length * 16 + 12,
      alarm: !!alarm,
    };
  });

  protected readonly description = computed(() => {
    const points = this.points();
    const parameter = this.parameter();
    const unit = this.unit();
    const thresholds = this.own()
      .map((t) => `seuil ${t.operator === 'lt' ? 'inférieur' : 'supérieur'} ${formatValue(parameter, t.value)} ${unit}`)
      .join(', ');
    if (points.length === 0) return `${this.label()} : aucune mesure sur la période. ${thresholds}`;
    const values = points.map((p) => p.value);
    return (
      `${this.label()} de ${formatTime(this.from(), false)} à ${formatTime(this.to(), false)} : ` +
      `de ${formatValue(parameter, Math.min(...values))} à ${formatValue(parameter, Math.max(...values))} ${unit}, ` +
      `dernière valeur ${formatValue(parameter, values.at(-1))} ${unit}. ${thresholds}. ` +
      `${this.alarms().length} alarme(s) sur la période. Flèches gauche et droite pour parcourir les mesures.`
    );
  });

  protected onPointer(event: PointerEvent): void {
    const rect = (event.currentTarget as SVGElement).getBoundingClientRect();
    const px = event.clientX - rect.left;
    if (px < MARGIN.left || px > MARGIN.left + this.plotWidth()) {
      this.cursorChange.emit(null);
      return;
    }
    this.cursorChange.emit(this.from() + ((px - MARGIN.left) / this.plotWidth()) * (this.to() - this.from()));
  }

  protected onKey(event: KeyboardEvent): void {
    const points = this.points();
    if (points.length === 0) return;
    const current = this.cursor();
    let index = current === null ? points.length - 1 : nearestIndex(points, current);
    const stepSize = event.shiftKey ? 10 : 1;
    switch (event.key) {
      case 'ArrowLeft':
        index = current === null ? index : Math.max(0, index - stepSize);
        break;
      case 'ArrowRight':
        index = Math.min(points.length - 1, index + stepSize);
        break;
      case 'Home':
        index = 0;
        break;
      case 'End':
        index = points.length - 1;
        break;
      case 'Escape':
        this.cursorChange.emit(null);
        return;
      default:
        return;
    }
    event.preventDefault();
    this.cursorChange.emit(points[index].t);
  }
}
