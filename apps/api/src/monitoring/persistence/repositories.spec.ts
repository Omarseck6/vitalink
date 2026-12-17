import { alert, at, vitals } from '../../../test/fixtures.js';
import { createTestDatabase } from '../../../test/pglite-database.js';
import type { Database } from '../../database/database.js';
import { AlarmsRepository } from './alarms.repository.js';
import { MeasurementsRepository } from './measurements.repository.js';
import { MonitorsRepository } from './monitors.repository.js';

describe('repositories (real SQL on PGlite)', () => {
  let db: Database;
  let close: () => Promise<void>;

  beforeEach(async () => {
    ({ db, close } = await createTestDatabase());
  });
  afterEach(() => close());

  describe('MeasurementsRepository', () => {
    let repo: MeasurementsRepository;

    beforeEach(async () => {
      repo = new MeasurementsRepository(db);
      // 10 measurements, 200 ms apart, as the simulator sends them.
      for (let i = 0; i < 10; i++) {
        await repo.insert(vitals({ sequence: i + 1, timestamp: at(i * 0.2), spo2: { value: 90 + i, unit: '%' } }));
      }
    });

    it('returns the latest measurement', async () => {
      expect((await repo.latest('MON-001'))?.sequence).toBe(10);
      expect(await repo.latest('MON-404')).toBeNull();
    });

    it('paginates a period without gaps nor overlaps', async () => {
      const from = new Date(at(0));
      const to = new Date(at(10));
      const first = await repo.page('MON-001', from, to, 4, null);
      const second = await repo.page('MON-001', from, to, 4, first.nextCursor);
      const third = await repo.page('MON-001', from, to, 4, second.nextCursor);

      const sequences = [...first.items, ...second.items, ...third.items].map((m) => m.sequence);
      expect(sequences).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(third.nextCursor).toBeNull();
    });

    it('limits the page to the requested period', async () => {
      const page = await repo.page('MON-001', new Date(at(0.4)), new Date(at(1)), 100, null);
      expect(page.items.map((m) => m.sequence)).toEqual([3, 4, 5]);
    });

    it('detects missing messages and restarts from the sequence numbers', async () => {
      await repo.insert(vitals({ sequence: 14, timestamp: at(2.8) })); // 11 to 13 lost
      await repo.insert(vitals({ sequence: 3, timestamp: at(60) })); // restart, 1 and 2 lost

      const gaps = await repo.gaps('MON-001', new Date(at(0)), new Date(at(120)));
      expect(gaps).toMatchObject([
        { kind: 'gap', afterSequence: 10, beforeSequence: 14, missing: 3 },
        { kind: 'restart', afterSequence: 14, beforeSequence: 3, missing: 2 },
      ]);
      expect(gaps[0].lastBefore.toISOString()).toBe(at(1.8));
    });

    it('aggregates per time bucket', async () => {
      const buckets = await repo.series('MON-001', new Date(at(0)), new Date(at(10)), 1);
      expect(buckets).toHaveLength(2);
      expect(buckets[0]).toMatchObject({ count: 5, spo2Min: 90, spo2Max: 94, spo2Avg: 92 });
      expect(buckets[1]).toMatchObject({ count: 5, spo2Min: 95, spo2Max: 99 });
    });
  });

  describe('AlarmsRepository', () => {
    let repo: AlarmsRepository;

    beforeEach(async () => {
      repo = new AlarmsRepository(db);
      await repo.recordEvent(alert({ alertId: 'A1', timestamp: at(0) }));
      await repo.recordEvent(alert({ alertId: 'A1', state: 'cleared', timestamp: at(20) }));
      await repo.recordEvent(alert({ alertId: 'A2', timestamp: at(10) }));
      await repo.recordEvent(alert({ alertId: 'A3', deviceId: 'MON-005', patientId: 'PAT-0005', timestamp: at(30) }));
    });

    it('filters active and cleared alarms, newest first', async () => {
      const ids = async (status: 'active' | 'cleared' | 'all') =>
        (await repo.find({ status, limit: 10, cursor: null })).items.map((a) => a.alertId);
      expect(await ids('active')).toEqual(['A3', 'A2']);
      expect(await ids('cleared')).toEqual(['A1']);
      expect(await ids('all')).toEqual(['A3', 'A2', 'A1']);
    });

    it('filters by monitor and paginates', async () => {
      expect((await repo.find({ status: 'all', deviceId: 'MON-005', limit: 10, cursor: null })).items).toHaveLength(1);

      const first = await repo.find({ status: 'all', limit: 2, cursor: null });
      const second = await repo.find({ status: 'all', limit: 2, cursor: first.nextCursor });
      expect([...first.items, ...second.items].map((a) => a.alertId)).toEqual(['A3', 'A2', 'A1']);
      expect(second.nextCursor).toBeNull();
    });

    it('acknowledges an alarm once, recording who and why', async () => {
      const ack = { acknowledgedBy: 'Inf. Diallo', reason: 'Patient vu, capteur repositionné', comment: null };

      const result = await repo.acknowledge('A2', ack);
      expect(result.outcome).toBe('acknowledged');
      if (result.outcome === 'acknowledged') {
        expect(result.alarm).toMatchObject({ acknowledgedBy: 'Inf. Diallo', acknowledgementReason: ack.reason });
        expect(result.alarm.acknowledgedAt).toBeInstanceOf(Date);
      }

      expect((await repo.acknowledge('A2', { ...ack, acknowledgedBy: 'Someone else' })).outcome).toBe(
        'already-acknowledged',
      );
      expect((await repo.acknowledge('NOPE', ack)).outcome).toBe('not-found');
    });
  });

  describe('MonitorsRepository', () => {
    let repo: MonitorsRepository;

    beforeEach(async () => {
      repo = new MonitorsRepository(db);
      await repo.upsertSeen('MON-001', 'PAT-0001', 'normal');
    });

    it('starts with the simulator default configuration', async () => {
      expect(await repo.get('MON-001')).toMatchObject({
        sending: true,
        spo2Enabled: true,
        temperatureEnabled: true,
        thresholds: [
          { parameter: 'spo2', operator: 'lt', value: 90 },
          { parameter: 'temperature', operator: 'lt', value: 35 },
          { parameter: 'temperature', operator: 'gt', value: 38.5 },
        ],
      });
    });

    it('applies commands to the recorded configuration', async () => {
      await repo.applyCommand('MON-001', { command: 'stop' });
      await repo.applyCommand('MON-001', { command: 'set-parameters', temperature: false });
      await repo.applyCommand('MON-001', { command: 'set-threshold', parameter: 'spo2', operator: 'lt', value: 88 });
      await repo.applyCommand('MON-001', { command: 'remove-threshold', parameter: 'temperature', operator: 'gt' });

      const monitor = await repo.get('MON-001');
      expect(monitor).toMatchObject({ sending: false, spo2Enabled: true, temperatureEnabled: false });
      // One threshold per parameter + operator: 88 replaced 90.
      expect(monitor?.thresholds).toEqual(
        expect.arrayContaining([
          { parameter: 'spo2', operator: 'lt', value: 88 },
          { parameter: 'temperature', operator: 'lt', value: 35 },
        ]),
      );
      expect(monitor?.thresholds).toHaveLength(2);
    });

    it('lists the commands sent, newest first', async () => {
      await repo.recordCommand('MON-001', { command: 'stop' }, 'sent');
      await repo.recordCommand('MON-001', { command: 'start' }, 'failed');
      const rows = await repo.listCommands('MON-001', 10);
      expect(rows.map((r) => [r.payload.command, r.status])).toEqual([
        ['start', 'failed'],
        ['stop', 'sent'],
      ]);
    });

    it('keeps the known scenario when a message carries none', async () => {
      await repo.upsertSeen('MON-001', 'PAT-0001', null);
      expect((await repo.get('MON-001'))?.scenario).toBe('normal');
    });
  });
});
