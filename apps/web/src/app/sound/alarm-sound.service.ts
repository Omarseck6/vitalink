import { Injectable, InjectionToken, computed, effect, inject, signal } from '@angular/core';
import { Clock } from '../core/clock';
import { MonitoringStore } from '../core/monitoring.store';
import {
  INITIAL_SOUND_STATE,
  mute,
  playing,
  refresh,
  soundStatus,
  unmute,
  type SoundAlarm,
  type SoundKind,
} from './sound-policy';

/** Minimal audio element, so tests can replace the real one. */
export interface AlarmAudio {
  loop: boolean;
  muted: boolean;
  currentTime: number;
  play(): Promise<void>;
  pause(): void;
}

export const ALARM_AUDIO_FACTORY = new InjectionToken<(src: string) => AlarmAudio>('ALARM_AUDIO_FACTORY', {
  providedIn: 'root',
  factory: () => (src: string) => new Audio(src),
});

export const ALARM_SOUND_SOURCES: Record<SoundKind, string> = {
  critical: '/sounds/alarm-critical.wav',
  technical: '/sounds/alarm-technical.wav',
};

/**
 * Plays the alarm sounds following the rules of sound-policy.ts, for the alarms that are
 * active and not acknowledged. Exposes the sound state shown in the header.
 */
@Injectable({ providedIn: 'root' })
export class AlarmSoundService {
  private readonly store = inject(MonitoringStore);
  private readonly clock = inject(Clock);
  private readonly createAudio = inject(ALARM_AUDIO_FACTORY);

  private readonly players: Record<SoundKind, AlarmAudio> = {
    critical: this.createPlayer('critical'),
    technical: this.createPlayer('technical'),
  };
  private current: SoundKind | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly state = signal(INITIAL_SOUND_STATE);
  /** Precise "now" at mute expiry, between two clock ticks. */
  private readonly instant = signal(0);

  private readonly alarms = computed<SoundAlarm[]>(() =>
    this.store.unacknowledgedAlarms().map((a) => ({ alertId: a.alertId, type: a.type })),
  );
  private readonly now = computed(() => Math.max(this.clock.now(), this.instant()));

  readonly status = computed(() => soundStatus(this.state(), this.alarms(), this.now()));

  constructor() {
    // Mute expiry and "new alarm ends the mute".
    effect(() => {
      const current = this.state();
      const next = refresh(current, this.alarms(), this.now());
      if (next !== current) this.state.set(next);
    });
    // Drive the speaker.
    effect(() => {
      const status = this.status();
      if (status.kind === 'locked') {
        if (status.wanted) this.tryAutoplay(status.wanted);
        return;
      }
      this.play(playing(status));
    });
  }

  /**
   * "Activer le son": called from a click. After a user interaction with the page,
   * browsers allow audio, including for alarms that come later.
   */
  enable(): void {
    this.current = null;
    this.state.update((s) => ({ ...s, unlocked: true }));
  }

  /** "Couper le son 2 min". */
  mute(): void {
    const now = Date.now();
    const next = mute(this.state(), this.alarms(), now);
    this.state.set(next);
    clearTimeout(this.expiryTimer);
    this.expiryTimer = setTimeout(() => this.instant.set(Date.now()), (next.mutedUntil ?? now) - now);
  }

  /** "Réactiver le son" before the 2 minutes are over. */
  unmute(): void {
    clearTimeout(this.expiryTimer);
    this.state.update(unmute);
  }

  private play(kind: SoundKind | null): void {
    if (kind === this.current) return;
    if (this.current) this.stopPlayer(this.players[this.current]);
    this.current = kind;
    if (!kind) return;
    const player = this.players[kind];
    player.currentTime = 0;
    player.play().catch((error: unknown) => {
      // The browser refused (autoplay policy): ask the user to enable the sound.
      console.warn('[VitaLink] alarm sound blocked by the browser', error);
      this.current = null;
      this.state.update((s) => ({ ...s, unlocked: false }));
    });
  }

  /** Before any click: some browsers allow it (site already trusted). */
  private tryAutoplay(kind: SoundKind): void {
    if (this.current) return;
    const player = this.players[kind];
    player.currentTime = 0;
    this.current = kind;
    player.play().then(
      () => this.state.update((s) => ({ ...s, unlocked: true })),
      () => (this.current = null),
    );
  }

  private stopPlayer(player: AlarmAudio): void {
    player.pause();
    player.currentTime = 0;
  }

  private createPlayer(kind: SoundKind): AlarmAudio {
    const player = this.createAudio(ALARM_SOUND_SOURCES[kind]);
    player.loop = true;
    return player;
  }
}
