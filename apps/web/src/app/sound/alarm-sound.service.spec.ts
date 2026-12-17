import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Alarm } from '../core/api.types';
import { Clock } from '../core/clock';
import { MonitoringStore } from '../core/monitoring.store';
import { ALARM_AUDIO_FACTORY, AlarmSoundService, type AlarmAudio } from './alarm-sound.service';

class FakeAudio implements AlarmAudio {
  loop = false;
  muted = false;
  currentTime = 0;
  isPlaying = false;
  refuse = false;
  constructor(readonly src: string) {}
  play(): Promise<void> {
    if (this.refuse) return Promise.reject(new DOMException('blocked', 'NotAllowedError'));
    this.isPlaying = true;
    return Promise.resolve();
  }
  pause(): void {
    this.isPlaying = false;
  }
}

const alarm = (alertId: string, type: Alarm['type']): Alarm => ({
  alertId,
  deviceId: 'MON-002',
  patientId: 'PAT-0002',
  type,
  severity: type === 'threshold' ? 'critical' : 'warning',
  parameter: 'spo2',
  operator: type === 'threshold' ? 'lt' : null,
  threshold: type === 'threshold' ? 90 : null,
  active: true,
  raisedAt: '2026-12-17T10:00:00.000Z',
  raisedValue: 86,
  raisedMessage: null,
  clearedAt: null,
  clearedValue: null,
  clearedMessage: null,
  acknowledgement: null,
});

describe('AlarmSoundService', () => {
  let alarms: ReturnType<typeof signal<Alarm[]>>;
  let now: ReturnType<typeof signal<number>>;
  let audios: Record<string, FakeAudio>;
  let service: AlarmSoundService;

  const critical = () => audios['/sounds/alarm-critical.wav'];
  const technical = () => audios['/sounds/alarm-technical.wav'];
  const settle = async () => {
    TestBed.tick();
    await Promise.resolve();
    TestBed.tick();
  };

  beforeEach(() => {
    alarms = signal<Alarm[]>([]);
    now = signal(Date.now());
    audios = {};
    TestBed.configureTestingModule({
      providers: [
        { provide: MonitoringStore, useValue: { unacknowledgedAlarms: alarms } },
        { provide: Clock, useValue: { now } },
        {
          provide: ALARM_AUDIO_FACTORY,
          useValue: (src: string) => (audios[src] = Object.assign(new FakeAudio(src), { refuse: true })),
        },
      ],
    });
    service = TestBed.inject(AlarmSoundService);
  });

  it('loops the critical sound once enabled, and only one sound at a time', async () => {
    alarms.set([alarm('t1', 'technical'), alarm('c1', 'threshold')]);
    await settle();
    expect(service.status()).toEqual({ kind: 'locked', wanted: 'critical' });

    critical().refuse = technical().refuse = false;
    service.enable();
    await settle();

    expect(critical().loop).toBe(true);
    expect(critical().isPlaying).toBe(true);
    expect(technical().isPlaying).toBe(false);
  });

  it('mutes for 2 minutes, then restarts at once for a new alarm', async () => {
    critical().refuse = technical().refuse = false;
    service.enable();
    alarms.set([alarm('c1', 'threshold')]);
    await settle();

    service.mute();
    await settle();
    expect(critical().isPlaying).toBe(false);
    expect(service.status().kind).toBe('muted');

    alarms.set([alarm('c1', 'threshold'), alarm('t2', 'technical')]);
    await settle();
    expect(service.status()).toEqual({ kind: 'active', playing: 'critical' });
    expect(critical().isPlaying).toBe(true);
  });

  it('resumes after 2 minutes when the alarm is still active', async () => {
    critical().refuse = technical().refuse = false;
    service.enable();
    alarms.set([alarm('c1', 'threshold')]);
    await settle();
    service.mute();
    await settle();

    now.set(Date.now() + 2 * 60_000 + 1);
    await settle();
    expect(critical().isPlaying).toBe(true);
  });

  it('stops when the alarm is cleared or acknowledged, and plays technical alone', async () => {
    critical().refuse = technical().refuse = false;
    service.enable();
    alarms.set([alarm('c1', 'threshold'), alarm('t1', 'technical')]);
    await settle();

    alarms.set([alarm('t1', 'technical')]);
    await settle();
    expect(critical().isPlaying).toBe(false);
    expect(technical().isPlaying).toBe(true);

    alarms.set([]);
    await settle();
    expect(technical().isPlaying).toBe(false);
    expect(service.status()).toEqual({ kind: 'active', playing: null });
  });
});
