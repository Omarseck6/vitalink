import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, signal } from '@angular/core';
import type { Alarm, Parameter } from '../../core/api.types';
import { alarmCondition, formatTime, PARAMETER_LABEL } from '../../core/format';

const LEFT = 44;
const RIGHT = 12;
const ROW = 28;

/** Alarm strip of the patient screen: one row per parameter, aligned with the charts. */
@Component({
  selector: 'app-alarm-timeline',
  template: `
    <svg [attr.width]="width()" [attr.height]="height" role="img" [attr.aria-label]="description()">
      <defs>
        <pattern id="timeline-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="3" height="6" fill="var(--color-technical)" />
          <rect x="3" width="3" height="6" fill="#f2c27b" />
        </pattern>
      </defs>
      @for (row of rows; track row; let i = $index) {
        <text class="axis" x="0" [attr.y]="i * ROW + 19">{{ i === 0 ? 'SpO2' : 'Temp.' }}</text>
        <rect class="track" [attr.x]="LEFT" [attr.y]="i * ROW + 6" [attr.width]="plotWidth()" height="16" rx="4" />
      }
      @for (b of bands(); track b.alertId) {
        <rect
          [class]="'band ' + b.type"
          [attr.fill]="b.type === 'technical' ? 'url(#timeline-hatch)' : null"
          [attr.x]="b.x"
          [attr.y]="b.row * ROW + 6"
          [attr.width]="b.width"
          height="16"
          rx="3"
        >
          <title>{{ b.title }}</title>
        </rect>
        @if (b.ackX !== null) {
          <path class="ack" [attr.d]="'M' + (b.ackX - 5) + ' ' + (b.row * ROW + 31) + 'l5 -8l5 8z'"><title>Acquittée</title></path>
        }
      }
      @if (cursorX(); as x) {
        <line class="cursor" [attr.x1]="x" [attr.x2]="x" y1="2" [attr.y2]="height - 2" />
      }
    </svg>
    @if (bands().length === 0) {
      <p class="empty">Aucune alarme sur cette période.</p>
    }
  `,
  styles: `
    :host { display: block; position: relative; }
    svg { display: block; overflow: visible; }
    .axis { font-size: 11px; fill: var(--color-text-muted); font-weight: 600; }
    .track { fill: var(--color-bg); }
    .band.threshold { fill: var(--color-alarm); }
    .ack { fill: var(--color-navy); }
    .cursor { stroke: var(--color-navy); stroke-dasharray: 3 3; }
    .empty { position: absolute; inset: 0 0 0 44px; display: grid; place-items: center; margin: 0; font-size: 13px; color: var(--color-text-muted); pointer-events: none; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlarmTimelineComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly alarms = input.required<readonly Alarm[]>();
  readonly from = input.required<number>();
  readonly to = input.required<number>();
  readonly cursor = input<number | null>(null);

  protected readonly LEFT = LEFT;
  protected readonly ROW = ROW;
  protected readonly rows: Parameter[] = ['spo2', 'temperature'];
  protected readonly height = ROW * 2 + 8;
  protected readonly width = signal(600);
  protected readonly plotWidth = computed(() => this.width() - LEFT - RIGHT);

  constructor() {
    const observer = new ResizeObserver(([entry]) => this.width.set(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(this.host.nativeElement);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  private x(t: number): number {
    return LEFT + ((t - this.from()) / (this.to() - this.from())) * this.plotWidth();
  }

  protected readonly bands = computed(() => {
    const from = this.from();
    const to = this.to();
    return this.alarms()
      .filter((a) => a.raisedAt && Date.parse(a.raisedAt) <= to && (a.clearedAt ? Date.parse(a.clearedAt) : to) >= from)
      .map((a) => {
        const start = Math.max(from, Date.parse(a.raisedAt as string));
        const end = Math.min(to, a.clearedAt ? Date.parse(a.clearedAt) : to);
        const x = this.x(start);
        const ack = a.acknowledgement ? Date.parse(a.acknowledgement.at) : null;
        const kind = a.type === 'threshold' ? 'Alarme critique' : 'Alarme technique';
        return {
          alertId: a.alertId,
          type: a.type,
          row: a.parameter === 'spo2' ? 0 : 1,
          x,
          width: Math.max(3, this.x(end) - x),
          ackX: ack !== null && ack >= from && ack <= to ? this.x(ack) : null,
          title: `${kind} · ${alarmCondition(a)} · ${formatTime(a.raisedAt)} → ${a.clearedAt ? formatTime(a.clearedAt) : 'en cours'}`,
        };
      });
  });

  protected readonly cursorX = computed(() => {
    const t = this.cursor();
    return t === null || t < this.from() || t > this.to() ? null : this.x(t);
  });

  protected readonly description = computed(() => {
    const bands = this.bands();
    if (bands.length === 0) return 'Frise des alarmes : aucune alarme sur la période.';
    return `Frise des alarmes : ${bands.map((b) => b.title).join(' ; ')}.`;
  });

  protected readonly labels = PARAMETER_LABEL;
}
