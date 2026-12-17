/**
 * Alarm sound rules (pure logic, no audio, no timers: easy to test).
 *
 * - critical sound while a threshold alarm is active and not acknowledged;
 * - technical sound for technical alarms;
 * - one sound at a time, critical first;
 * - "Couper le son 2 min": silence, the alarms stay displayed;
 *   a new alarm during the mute restarts the sound immediately;
 *   after 2 min the sound resumes if an alarm is still active;
 * - the sound stops by itself when the alarms are cleared (they leave the list).
 */
export type SoundKind = 'critical' | 'technical';

export interface SoundAlarm {
  alertId: string;
  type: 'threshold' | 'technical';
}

export const MUTE_DURATION_MS = 2 * 60_000;

export interface SoundState {
  /** false until the browser allowed audio (autoplay policy): "Activer le son". */
  unlocked: boolean;
  mutedUntil: number | null;
  /** Alarms present when the sound was muted: any other one is "new" and ends the mute. */
  mutedAlertIds: ReadonlySet<string>;
}

export const INITIAL_SOUND_STATE: SoundState = { unlocked: false, mutedUntil: null, mutedAlertIds: new Set() };

/** Sound wanted by the alarms that need attention (active and not acknowledged). */
export function wantedSound(alarms: readonly SoundAlarm[]): SoundKind | null {
  if (alarms.some((a) => a.type === 'threshold')) return 'critical';
  if (alarms.some((a) => a.type === 'technical')) return 'technical';
  return null;
}

export function mute(state: SoundState, alarms: readonly SoundAlarm[], now: number): SoundState {
  return { ...state, mutedUntil: now + MUTE_DURATION_MS, mutedAlertIds: new Set(alarms.map((a) => a.alertId)) };
}

export function unmute(state: SoundState): SoundState {
  return { ...state, mutedUntil: null, mutedAlertIds: new Set() };
}

/** Ends the mute when it expired or when a new alarm appeared. */
export function refresh(state: SoundState, alarms: readonly SoundAlarm[], now: number): SoundState {
  if (state.mutedUntil === null) return state;
  if (now >= state.mutedUntil) return unmute(state);
  if (alarms.some((a) => !state.mutedAlertIds.has(a.alertId))) return unmute(state);
  return state;
}

export type SoundStatus =
  | { kind: 'locked'; wanted: SoundKind | null }
  | { kind: 'muted'; remainingMs: number; wanted: SoundKind | null }
  | { kind: 'active'; playing: SoundKind | null };

/** What the speaker plays and what the header shows. Call with a refreshed state. */
export function soundStatus(state: SoundState, alarms: readonly SoundAlarm[], now: number): SoundStatus {
  const wanted = wantedSound(alarms);
  if (!state.unlocked) return { kind: 'locked', wanted };
  if (state.mutedUntil !== null && now < state.mutedUntil) {
    return { kind: 'muted', remainingMs: state.mutedUntil - now, wanted };
  }
  return { kind: 'active', playing: wanted };
}

export function playing(status: SoundStatus): SoundKind | null {
  return status.kind === 'active' ? status.playing : null;
}
