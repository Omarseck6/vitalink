import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { GENERIC_ERROR_MESSAGE, ErrorNotifier } from './core/errors';
import { MonitoringStore } from './core/monitoring.store';
import { ConnectionStatusComponent, linkState } from './layout/connection-status.component';
import { SoundControlComponent } from './layout/sound-control.component';
import { IconComponent } from './shared/icon.component';
import { AlarmSoundService } from './sound/alarm-sound.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ConnectionStatusComponent, SoundControlComponent, IconComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly store = inject(MonitoringStore);
  protected readonly errors = inject(ErrorNotifier);
  protected readonly genericError = GENERIC_ERROR_MESSAGE;
  protected readonly link = computed(() => linkState(this.store.streamState(), this.store.brokerStatus()));
  protected readonly alarmCount = computed(() => this.store.activeAlarms().length);

  constructor() {
    this.store.start();
    // Created now so that sound follows alarms on every page.
    inject(AlarmSoundService);
  }
}
