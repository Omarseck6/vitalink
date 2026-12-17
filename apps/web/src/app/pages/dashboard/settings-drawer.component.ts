import { ChangeDetectionStrategy, Component, type ElementRef, computed, effect, inject, input, output, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MonitoringStore } from '../../core/monitoring.store';
import { IconComponent } from '../../shared/icon.component';
import { MonitorSettingsComponent } from '../../shared/monitor-settings.component';

/** Side sheet of the overview with the settings of one monitor. */
@Component({
  selector: 'app-settings-drawer',
  imports: [RouterLink, IconComponent, MonitorSettingsComponent],
  template: `
    <dialog #dialog class="drawer" aria-labelledby="drawer-title" (close)="closed.emit()">
      @if (monitor(); as m) {
        <div class="head">
          <div>
            <h2 id="drawer-title">Réglages · {{ m.config.patientId }}</h2>
            <p class="muted">{{ m.deviceId }}</p>
          </div>
          <button type="button" class="icon-btn" (click)="close()" aria-label="Fermer les réglages"><app-icon name="close" [size]="18" /></button>
        </div>
        <app-monitor-settings [monitor]="m" />
        <a class="detail-link" [routerLink]="['/patients', m.deviceId]" (click)="close()">
          Voir les courbes et l'aperçu des seuils <app-icon name="chevron" [size]="14" />
        </a>
      }
    </dialog>
  `,
  styles: `
    .drawer {
      position: fixed;
      inset: 0 0 0 auto;
      width: min(420px, 100vw);
      max-width: none;
      height: 100vh;
      max-height: none;
      margin: 0;
      padding: 20px 24px;
      border: 0;
      box-shadow: -12px 0 40px rgba(14, 31, 58, 0.25);
      color: var(--color-text);
      overflow-y: auto;
    }
    .drawer::backdrop { background: rgba(14, 31, 58, 0.35); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; }
    h2 { font-size: 18px; }
    .head p { margin: 2px 0 0; font-size: 13px; }
    .icon-btn { display: inline-flex; padding: 6px; border: 0; border-radius: 8px; background: transparent; color: inherit; cursor: pointer; }
    .icon-btn:hover { background: var(--color-bg); }
    .detail-link { display: inline-flex; align-items: center; gap: 4px; margin-top: 24px; font-size: 14px; font-weight: 600; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsDrawerComponent {
  private readonly store = inject(MonitoringStore);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly deviceId = input<string | null>(null);
  readonly closed = output<void>();

  protected readonly monitor = computed(() => {
    const id = this.deviceId();
    return id ? (this.store.monitors().find((m) => m.deviceId === id) ?? null) : null;
  });
  private readonly open = computed(() => this.deviceId() !== null);

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.open() && !dialog.open) dialog.showModal();
      if (!this.open() && dialog.open) dialog.close();
    });
  }

  protected close(): void {
    this.dialog().nativeElement.close();
  }
}
