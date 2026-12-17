import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { IconComponent } from '../shared/icon.component';
import { AlarmSoundService } from '../sound/alarm-sound.service';

/** Sound state, always visible in the header, with the matching action. */
@Component({
  selector: 'app-sound-control',
  imports: [IconComponent],
  template: `
    @let s = status();
    <div class="sound" [attr.data-state]="state()">
      <span class="label" role="status">
        @switch (s.kind) {
          @case ('locked') {
            <app-icon name="sound-off" [size]="18" />
            {{ s.wanted ? 'Alarme sans son' : 'Son désactivé' }}
          }
          @case ('muted') {
            <app-icon name="sound-off" [size]="18" />
            Son coupé · <span class="num">{{ remaining() }}</span>
          }
          @case ('active') {
            <app-icon name="sound-on" [size]="18" />
            @if (s.playing === 'critical') {
              Alarme sonore critique
            } @else if (s.playing === 'technical') {
              Alarme sonore technique
            } @else {
              Son actif
            }
          }
        }
      </span>
      @switch (s.kind) {
        @case ('locked') {
          <button type="button" class="action" (click)="sound.enable()">Activer le son</button>
        }
        @case ('muted') {
          <button type="button" class="action" (click)="sound.unmute()">Réactiver</button>
        }
        @case ('active') {
          @if (s.playing) {
            <button type="button" class="action" (click)="sound.mute()">Couper le son 2 min</button>
          }
        }
      }
    </div>
  `,
  styles: `
    .sound {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.08);
      color: #fff;
    }
    .label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 10px;
      font-size: 13px;
      font-weight: 600;
    }
    [data-state='idle'] app-icon { color: #3dd68c; }
    [data-state='playing'] { background: #c62828; }
    [data-state='muted'] app-icon { color: #ffcf8a; }
    [data-state='locked-alarm'] { background: #c62828; animation: critical-pulse 1.2s ease-in-out infinite; }
    .action {
      min-height: 32px;
      padding: 0 12px;
      border: 0;
      border-radius: 8px;
      background: #fff;
      color: #0e1f3a;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SoundControlComponent {
  protected readonly sound = inject(AlarmSoundService);
  protected readonly status = this.sound.status;

  protected readonly state = computed(() => {
    const s = this.status();
    if (s.kind === 'locked') return s.wanted ? 'locked-alarm' : 'locked';
    if (s.kind === 'muted') return 'muted';
    return s.playing ? 'playing' : 'idle';
  });

  protected readonly remaining = computed(() => {
    const s = this.status();
    if (s.kind !== 'muted') return '';
    const seconds = Math.ceil(s.remainingMs / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });
}
