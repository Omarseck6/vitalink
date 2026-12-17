import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MonitoringStore } from '../../core/monitoring.store';
import { IconComponent } from '../../shared/icon.component';

/** Patient detail screen (charts, thresholds, journal): built in the next step. */
@Component({
  selector: 'app-patient-page',
  imports: [RouterLink, IconComponent],
  template: `
    <a routerLink="/" class="btn btn-quiet"><app-icon name="back" [size]="14" /> Vue d'ensemble</a>
    <h1 style="margin-top: 16px">{{ monitor()?.config?.patientId ?? deviceId() }}</h1>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PatientPage {
  private readonly store = inject(MonitoringStore);
  readonly deviceId = input.required<string>();
  protected readonly monitor = computed(() => this.store.monitors().find((m) => m.deviceId === this.deviceId()) ?? null);
}
