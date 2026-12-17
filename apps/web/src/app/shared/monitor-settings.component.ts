import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, output, signal } from '@angular/core';
import { concat, last } from 'rxjs';
import type { Command, Parameter, Threshold } from '../core/api.types';
import { useErrorNotifier } from '../core/errors';
import { formatValue, PARAMETER_LABEL, PARAMETER_UNIT } from '../core/format';
import { MonitoringStore, type MonitorView } from '../core/monitoring.store';
import { IconComponent } from './icon.component';
import {
  breaches,
  THRESHOLD_LIMITS,
  thresholdCommands,
  toRows,
  toThresholds,
  validateRows,
  type ThresholdRow,
} from './threshold-draft';

const sameThresholds = (a: readonly Threshold[], b: readonly Threshold[]) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Settings of one monitor: sending on/off, parameters sent, alarm thresholds.
 * Thresholds are edited as a draft: the impact is previewed (text, and dotted lines on the
 * charts through `previewChange`) before anything is sent to the monitor.
 */
@Component({
  selector: 'app-monitor-settings',
  imports: [IconComponent],
  templateUrl: './monitor-settings.component.html',
  styleUrl: './monitor-settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MonitorSettingsComponent {
  private readonly store = inject(MonitoringStore);
  private readonly reportError = useErrorNotifier();

  readonly monitor = input.required<MonitorView>();
  /** Draft thresholds while they differ from the applied ones, null otherwise. */
  readonly previewChange = output<Threshold[] | null>();

  protected readonly labels = PARAMETER_LABEL;
  protected readonly units = PARAMETER_UNIT;
  protected readonly limits = THRESHOLD_LIMITS;
  protected readonly parameters: Parameter[] = ['spo2', 'temperature'];

  private readonly applied = computed(() => this.monitor().config.thresholds, { equal: sameThresholds });
  private readonly deviceId = computed(() => this.monitor().deviceId);

  /** Reset to the applied thresholds whenever they change (applied here or elsewhere). */
  protected readonly rows = linkedSignal<{ id: string; applied: readonly Threshold[] }, ThresholdRow[]>({
    source: () => ({ id: this.deviceId(), applied: this.applied() }),
    computation: ({ applied }) => toRows(applied),
  });

  protected readonly errors = computed(() => validateRows(this.rows()));
  protected readonly valid = computed(() => this.errors().every((e) => e === ''));
  protected readonly pending = computed(() => thresholdCommands(this.applied(), this.rows()));
  protected readonly dirty = computed(() => this.pending().length > 0);

  protected readonly busy = signal<'sending' | 'parameters' | 'thresholds' | null>(null);
  protected readonly confirmStop = signal(false);

  /** One line per changed threshold, with its effect on the current value. */
  protected readonly impact = computed(() => {
    const latest = this.monitor().latest;
    return toThresholds(this.rows())
      .filter((t) => this.pending().some((c) => c.command === 'set-threshold' && c.parameter === t.parameter && c.operator === t.operator))
      .map((t) => {
        const current = latest?.[t.parameter];
        const sign = t.operator === 'lt' ? 'sous' : 'au-dessus de';
        const text = `Alarme ${PARAMETER_LABEL[t.parameter]} ${sign} ${formatValue(t.parameter, t.value)} ${PARAMETER_UNIT[t.parameter]}`;
        const now =
          current === null || current === undefined
            ? ''
            : breaches(t, current)
              ? ` : valeur actuelle ${formatValue(t.parameter, current)} ${PARAMETER_UNIT[t.parameter]}, l'alarme se déclenchera dès l'application.`
              : ` : valeur actuelle ${formatValue(t.parameter, current)} ${PARAMETER_UNIT[t.parameter]}, pas d'alarme.`;
        return { text: text + now, alarm: breaches(t, current) };
      });
  });

  protected readonly removed = computed(() =>
    this.pending()
      .filter((c) => c.command === 'remove-threshold')
      .map((c) => `${PARAMETER_LABEL[c.parameter]} ${c.operator === 'lt' ? 'bas' : 'haut'} : seuil supprimé, plus d'alarme.`),
  );

  constructor() {
    effect(() => this.previewChange.emit(this.dirty() && this.valid() ? toThresholds(this.rows()) : null));
  }

  protected setEnabled(index: number, enabled: boolean): void {
    this.rows.update((rows) => rows.map((r, i) => (i === index ? { ...r, enabled } : r)));
  }

  protected setValue(index: number, raw: string): void {
    const value = raw.trim() === '' ? null : Number(raw.replace(',', '.'));
    this.rows.update((rows) => rows.map((r, i) => (i === index ? { ...r, value } : r)));
  }

  protected cancel(): void {
    this.rows.set(toRows(this.applied()));
  }

  protected applyThresholds(): void {
    const commands = this.pending();
    if (!this.valid() || commands.length === 0) return;
    this.run('thresholds', commands);
  }

  protected toggleParameter(parameter: Parameter, enabled: boolean): void {
    const current = this.monitor().config.parameters;
    this.run('parameters', [{ command: 'set-parameters', ...current, [parameter]: enabled }]);
  }

  protected start(): void {
    this.run('sending', [{ command: 'start' }]);
  }

  protected stop(): void {
    this.confirmStop.set(false);
    this.run('sending', [{ command: 'stop' }]);
  }

  /** Sends the commands one after the other; the panel follows the configuration pushed back. */
  private run(kind: 'sending' | 'parameters' | 'thresholds', commands: Command[]): void {
    const deviceId = this.deviceId();
    this.busy.set(kind);
    concat(...commands.map((c) => this.store.sendCommand(deviceId, c)))
      .pipe(last())
      .subscribe({
        next: () => this.busy.set(null),
        error: (error: unknown) => {
          this.busy.set(null);
          this.reportError(error);
        },
      });
  }

  protected step(row: ThresholdRow): number {
    return THRESHOLD_LIMITS[row.parameter].step;
  }

  protected rowLabel(row: ThresholdRow): string {
    return `${PARAMETER_LABEL[row.parameter]} ${row.operator === 'lt' ? 'basse' : 'haute'}`;
  }
}
