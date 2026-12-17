import {
  INITIAL_SOUND_STATE,
  MUTE_DURATION_MS,
  mute,
  playing,
  refresh,
  soundStatus,
  wantedSound,
  type SoundAlarm,
  type SoundState,
} from './sound-policy';

const critical = (id = 'c1'): SoundAlarm => ({ alertId: id, type: 'threshold' });
const technical = (id = 't1'): SoundAlarm => ({ alertId: id, type: 'technical' });
const unlocked: SoundState = { ...INITIAL_SOUND_STATE, unlocked: true };

/** State after time passes / alarms change, as the service does it. */
const at = (state: SoundState, alarms: SoundAlarm[], now: number) => {
  const next = refresh(state, alarms, now);
  return { state: next, status: soundStatus(next, alarms, now) };
};

describe('sound policy', () => {
  it('plays nothing without alarm', () => {
    expect(wantedSound([])).toBeNull();
    expect(playing(soundStatus(unlocked, [], 0))).toBeNull();
  });

  it('plays one sound at a time, critical before technical', () => {
    expect(wantedSound([technical()])).toBe('technical');
    expect(wantedSound([technical(), critical()])).toBe('critical');
  });

  it('stays silent until the browser allowed audio, and says which sound is waiting', () => {
    expect(soundStatus(INITIAL_SOUND_STATE, [critical()], 0)).toEqual({ kind: 'locked', wanted: 'critical' });
  });

  it('stops when the alarm is cleared (it leaves the active list)', () => {
    expect(playing(soundStatus(unlocked, [critical()], 0))).toBe('critical');
    expect(playing(soundStatus(unlocked, [], 1000))).toBeNull();
  });

  describe('mute for 2 minutes', () => {
    const muted = mute(unlocked, [critical()], 0);

    it('silences the sound and shows the remaining time', () => {
      expect(at(muted, [critical()], 18_000).status).toEqual({
        kind: 'muted',
        remainingMs: MUTE_DURATION_MS - 18_000,
        wanted: 'critical',
      });
    });

    it('resumes after 2 minutes if the alarm is still active', () => {
      const later = at(muted, [critical()], MUTE_DURATION_MS);
      expect(playing(later.status)).toBe('critical');
      expect(later.state.mutedUntil).toBeNull();
    });

    it('stays silent after 2 minutes when the alarm was cleared meanwhile', () => {
      expect(playing(at(muted, [], MUTE_DURATION_MS).status)).toBeNull();
    });

    it('restarts immediately when a new alarm appears', () => {
      expect(playing(at(muted, [critical(), technical('t9')], 30_000).status)).toBe('critical');
    });

    it('restarts with the technical sound for a new technical alarm', () => {
      const mutedTechnical = mute(unlocked, [technical('t1')], 0);
      expect(playing(at(mutedTechnical, [technical('t1'), technical('t2')], 5_000).status)).toBe('technical');
    });

    it('does not restart when a muted alarm is cleared and others remain', () => {
      const twoMuted = mute(unlocked, [critical('c1'), critical('c2')], 0);
      expect(at(twoMuted, [critical('c2')], 10_000).status.kind).toBe('muted');
    });
  });
});
