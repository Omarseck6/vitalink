import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MonitoringStore } from '../core/monitoring.store';
import { IconComponent } from '../shared/icon.component';

export type LinkState = 'connecting' | 'live' | 'broker-down' | 'lost';

/** Header pill: is what the screen shows live? */
@Component({
  selector: 'app-connection-status',
  imports: [IconComponent],
  template: `
    <div class="pill" role="status" [attr.data-state]="state()">
      @switch (state()) {
        @case ('live') {
          <span class="dot" aria-hidden="true"></span> Serveur connecté · temps réel
        }
        @case ('connecting') {
          <span class="dot" aria-hidden="true"></span> Connexion au serveur…
        }
        @case ('broker-down') {
          <app-icon name="link-off" /> Moniteurs injoignables
        }
        @case ('lost') {
          <app-icon name="link-off" /> Connexion perdue · reconnexion…
        }
      }
    </div>
  `,
  styles: `
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
    }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
    [data-state='live'] { background: rgba(46, 160, 103, 0.18); color: #bff0d6; .dot { background: #3dd68c; } }
    [data-state='connecting'] { background: rgba(255, 255, 255, 0.1); color: #c9d6e8; }
    [data-state='broker-down'] { background: #fef3e2; color: #8a3e06; }
    [data-state='lost'] { background: #fdecec; color: #9f1f1f; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConnectionStatusComponent {
  private readonly store = inject(MonitoringStore);
  readonly state = computed(() => linkState(this.store.streamState(), this.store.brokerStatus()));
}

export function linkState(stream: 'connecting' | 'open' | 'lost', broker: string): LinkState {
  if (stream === 'lost') return 'lost';
  if (stream === 'connecting') return 'connecting';
  return broker === 'connected' ? 'live' : 'broker-down';
}
