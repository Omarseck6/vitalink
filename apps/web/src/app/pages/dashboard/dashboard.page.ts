import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { Alarm } from '../../core/api.types';
import { GENERIC_ERROR_MESSAGE } from '../../core/errors';
import { MonitoringStore } from '../../core/monitoring.store';
import type { MonitorStatus } from '../../core/monitor-status';
import { AcknowledgeDialogComponent } from '../../shared/acknowledge-dialog.component';
import { ActiveAlarmsComponent } from './active-alarms.component';
import { MonitorCardComponent } from './monitor-card.component';
import { SettingsDrawerComponent } from './settings-drawer.component';

type Filter = 'all' | 'critical' | 'technical' | 'stopped' | 'stable';

const FILTERS: { id: Filter; label: string; matches: (s: MonitorStatus) => boolean }[] = [
  { id: 'all', label: 'Tous', matches: () => true },
  { id: 'critical', label: 'Critiques', matches: (s) => s === 'critical' },
  { id: 'technical', label: 'Techniques', matches: (s) => s === 'technical' || s === 'stale' },
  { id: 'stopped', label: 'Arrêtés', matches: (s) => s === 'stopped' || s === 'no-data' },
  { id: 'stable', label: 'Stables', matches: (s) => s === 'stable' },
];

@Component({
  selector: 'app-dashboard-page',
  imports: [MonitorCardComponent, ActiveAlarmsComponent, AcknowledgeDialogComponent, SettingsDrawerComponent],
  templateUrl: './dashboard.page.html',
  styleUrl: './dashboard.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardPage {
  protected readonly store = inject(MonitoringStore);
  protected readonly genericError = GENERIC_ERROR_MESSAGE;
  protected readonly filter = signal<Filter>('all');
  protected readonly acknowledging = signal<Alarm | null>(null);
  protected readonly settingsFor = signal<string | null>(null);

  protected readonly filters = computed(() => {
    const monitors = this.store.monitors();
    return FILTERS.map((f) => ({ ...f, count: monitors.filter((m) => f.matches(m.status)).length }));
  });

  protected readonly visible = computed(() => {
    const filter = FILTERS.find((f) => f.id === this.filter()) ?? FILTERS[0];
    return this.store.monitors().filter((m) => filter.matches(m.status));
  });
}
