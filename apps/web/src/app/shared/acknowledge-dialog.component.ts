import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { Alarm } from '../core/api.types';
import { GENERIC_ERROR_MESSAGE } from '../core/errors';
import { alarmCondition, formatTime } from '../core/format';
import { MonitoringStore } from '../core/monitoring.store';
import { IconComponent } from './icon.component';

export const ACK_REASONS = [
  'Patient examiné, situation prise en charge',
  'Capteur repositionné ou remplacé',
  'Fausse alarme (mouvement, artefact)',
  'Seuil inadapté, réglage à revoir',
] as const;
const OTHER = 'Autre';
const NAME_KEY = 'vitalink.acknowledgedBy';

/**
 * Acknowledgement of an alarm by a caregiver: who (remembered on this workstation),
 * a mandatory reason, an optional comment (mandatory for "Autre").
 * Acknowledging silences the alarm sound; the alarm stays displayed until it is cleared.
 */
@Component({
  selector: 'app-acknowledge-dialog',
  imports: [FormsModule, IconComponent],
  template: `
    <dialog #dialog class="dialog" aria-labelledby="ack-title" (close)="closed.emit()" (cancel)="closed.emit()">
      @if (alarm(); as a) {
        <form (ngSubmit)="submit(a)" class="form">
          <div class="header">
            <h2 id="ack-title">Acquitter l'alarme</h2>
            <button type="button" class="icon-btn" (click)="close()" aria-label="Fermer"><app-icon name="close" [size]="18" /></button>
          </div>
          <div class="summary" [attr.data-type]="a.type">
            <app-icon [name]="a.type === 'threshold' ? 'alert' : 'probe-off'" [size]="18" />
            <div>
              <strong>{{ a.type === 'threshold' ? 'Critique' : 'Technique' }} · {{ a.patientId }}</strong>
              <div>{{ condition() }} · depuis {{ raisedAt() }}</div>
            </div>
          </div>

          <fieldset>
            <legend>Motif <span aria-hidden="true">*</span><span class="sr-only">(obligatoire)</span></legend>
            @for (r of reasons; track r) {
              <label class="radio">
                <input type="radio" name="reason" [value]="r" [(ngModel)]="reason" required />
                {{ r }}
              </label>
            }
          </fieldset>

          <label class="field">
            <span>Commentaire @if (reason() === other) { <span aria-hidden="true">*</span> }</span>
            <textarea name="comment" rows="2" maxlength="500" [(ngModel)]="comment" [required]="reason() === other"></textarea>
          </label>

          <label class="field">
            <span>Acquitté par <span aria-hidden="true">*</span></span>
            <input name="by" type="text" autocomplete="name" minlength="2" maxlength="80" [(ngModel)]="by" required />
          </label>

          @if (failed()) {
            <p class="error" role="alert">{{ genericError }}</p>
          }

          <div class="actions">
            <button type="button" class="btn btn-quiet" (click)="close()">Annuler</button>
            <button type="submit" class="btn btn-danger" [disabled]="!valid() || sending()">
              {{ sending() ? 'Envoi…' : 'Acquitter' }}
            </button>
          </div>
          <p class="hint muted">L'acquittement coupe le son de cette alarme. Elle reste affichée jusqu'à sa fin.</p>
        </form>
      }
    </dialog>
  `,
  styles: `
    .dialog {
      width: min(480px, calc(100vw - 32px));
      padding: 0;
      border: 0;
      border-radius: 16px;
      box-shadow: 0 24px 64px rgba(14, 31, 58, 0.35);
      color: var(--color-text);
    }
    .dialog::backdrop { background: rgba(14, 31, 58, 0.45); }
    .form { display: flex; flex-direction: column; gap: 16px; padding: 20px 24px 20px; }
    .header { display: flex; align-items: center; justify-content: space-between; }
    h2 { font-size: 18px; }
    .icon-btn { display: inline-flex; padding: 6px; border: 0; border-radius: 8px; background: transparent; cursor: pointer; color: inherit; }
    .icon-btn:hover { background: var(--color-bg); }
    .summary { display: flex; gap: 10px; padding: 12px; border-radius: 10px; font-size: 14px; }
    .summary[data-type='threshold'] { background: var(--color-alarm-soft); color: #7f1414; }
    .summary[data-type='technical'] { background: var(--color-technical-soft); color: #6e3105; }
    fieldset { margin: 0; padding: 0; border: 0; display: flex; flex-direction: column; gap: 6px; }
    legend { margin-bottom: 6px; font-weight: 600; font-size: 14px; }
    .radio { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid var(--color-border); border-radius: 8px; font-size: 14px; cursor: pointer; }
    .radio:has(input:checked) { border-color: var(--color-primary); background: var(--color-primary-soft); }
    .field { display: flex; flex-direction: column; gap: 6px; font-size: 14px; font-weight: 600; }
    input[type='text'], textarea {
      font: inherit; font-weight: 400; padding: 8px 10px; border: 1px solid #b8c3d1; border-radius: 8px; resize: vertical;
    }
    .error { margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--color-alarm-soft); color: #7f1414; font-size: 14px; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
    .hint { margin: 0; font-size: 12px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AcknowledgeDialogComponent {
  private readonly store = inject(MonitoringStore);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly alarm = input<Alarm | null>(null);
  readonly closed = output<void>();

  protected readonly reasons = [...ACK_REASONS, OTHER];
  protected readonly other = OTHER;
  protected readonly genericError = GENERIC_ERROR_MESSAGE;
  protected readonly reason = signal('');
  protected readonly comment = signal('');
  protected readonly by = signal(localStorage.getItem(NAME_KEY) ?? '');
  protected readonly sending = signal(false);
  protected readonly failed = signal(false);

  protected readonly condition = computed(() => {
    const a = this.alarm();
    return a ? alarmCondition(a) : '';
  });
  protected readonly raisedAt = computed(() => formatTime(this.alarm()?.raisedAt, false));
  protected readonly valid = computed(
    () =>
      this.reason() !== '' &&
      this.by().trim().length >= 2 &&
      (this.reason() !== OTHER || this.comment().trim().length >= 2),
  );

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.alarm()) {
        this.reason.set('');
        this.comment.set('');
        this.failed.set(false);
        if (!dialog.open) dialog.showModal();
      } else if (dialog.open) {
        dialog.close();
      }
    });
  }

  protected close(): void {
    this.dialog().nativeElement.close();
  }

  protected submit(alarm: Alarm): void {
    if (!this.valid() || this.sending()) return;
    const by = this.by().trim();
    const reason = this.reason() === OTHER ? `Autre : ${this.comment().trim()}` : this.reason();
    const comment = this.reason() === OTHER ? undefined : this.comment().trim() || undefined;
    this.sending.set(true);
    this.failed.set(false);
    this.store.acknowledge(alarm.alertId, { acknowledgedBy: by, reason: reason.slice(0, 200), comment }).subscribe({
      next: () => {
        localStorage.setItem(NAME_KEY, by);
        this.sending.set(false);
        this.close();
      },
      error: () => {
        // Already acknowledged by someone else (409) or any failure: generic message, details in console.
        this.sending.set(false);
        this.failed.set(true);
      },
    });
  }
}
