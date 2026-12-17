import { count } from 'drizzle-orm';
import { alert, at, vitals } from '../../../test/fixtures.js';
import { createTestDatabase } from '../../../test/pglite-database.js';
import type { Database } from '../../database/database.js';
import { alarmEvents, alarms, measurements, monitors, rejectedMessages } from '../../database/schema.js';
import { LiveEventsService, type LiveEvent } from '../live/live-events.js';
import { AlarmsRepository } from '../persistence/alarms.repository.js';
import { MeasurementsRepository } from '../persistence/measurements.repository.js';
import { MonitorsRepository } from '../persistence/monitors.repository.js';
import { IngestionService } from './ingestion.service.js';

const payload = (value: unknown) => Buffer.from(JSON.stringify(value));

describe('IngestionService (real SQL on PGlite)', () => {
  let db: Database;
  let close: () => Promise<void>;
  let service: IngestionService;
  let published: LiveEvent[];
  let live: LiveEventsService;

  const rowCount = async (table: typeof measurements | typeof alarmEvents | typeof alarms | typeof rejectedMessages) =>
    (await db.select({ n: count() }).from(table))[0].n;

  beforeEach(async () => {
    ({ db, close } = await createTestDatabase());
    live = new LiveEventsService();
    published = [];
    live.events$.subscribe((e) => published.push(e));
    service = new IngestionService(
      new MeasurementsRepository(db),
      new AlarmsRepository(db),
      new MonitorsRepository(db),
      live,
    );
  });

  afterEach(() => close());

  describe('vitals', () => {
    it('stores a message received twice only once, and pushes it only once', async () => {
      const message = payload(vitals({ sequence: 42 }));

      expect(await service.handle('monitors/MON-001/vitals', message)).toBe('stored');
      expect(await service.handle('monitors/MON-001/vitals', message)).toBe('duplicate');

      expect(await rowCount(measurements)).toBe(1);
      expect(published.filter((e) => e.type === 'vitals')).toHaveLength(1);
    });

    it('keeps measurements with a reused sequence after a simulator restart', async () => {
      await service.handle('monitors/MON-001/vitals', payload(vitals({ sequence: 1, timestamp: at(0) })));
      // The simulator restarted: its sequence starts again at 1, at a later time.
      await service.handle('monitors/MON-001/vitals', payload(vitals({ sequence: 1, timestamp: at(600) })));

      expect(await rowCount(measurements)).toBe(2);
    });

    it('signals a monitor restart when the sequence goes back in time order', async () => {
      await service.handle('monitors/MON-001/vitals', payload(vitals({ sequence: 500, timestamp: at(0) })));
      await service.handle('monitors/MON-001/vitals', payload(vitals({ sequence: 501, timestamp: at(0.2) })));
      await service.handle('monitors/MON-001/vitals', payload(vitals({ sequence: 1, timestamp: at(60) })));

      expect(published.filter((e) => e.type === 'restart')).toEqual([
        { type: 'restart', data: { deviceId: 'MON-001', at: at(60) } },
      ]);
    });

    it('closes the alarms the monitor forgot when it restarted', async () => {
      await service.handle('monitors/MON-002/vitals', payload(vitals({ deviceId: 'MON-002', patientId: 'PAT-0002', sequence: 500, timestamp: at(0) })));
      await service.handle('monitors/MON-002/alerts', payload(alert({ alertId: 'old', timestamp: at(0) })));
      await service.handle('monitors/MON-002/vitals', payload(vitals({ deviceId: 'MON-002', patientId: 'PAT-0002', sequence: 1, timestamp: at(60) })));
      await service.handle('monitors/MON-002/alerts', payload(alert({ alertId: 'new', timestamp: at(60.2) })));

      const rows = await db.select().from(alarms);
      expect(rows.find((a) => a.alertId === 'old')?.clearedAt?.toISOString()).toBe(at(60));
      expect(rows.find((a) => a.alertId === 'new')?.clearedAt).toBeNull();
    });

    it('notices a restart that happened while the API was down, from the stored data', async () => {
      await service.handle('monitors/MON-001/vitals', payload(vitals({ sequence: 500, timestamp: at(0) })));
      const restartedApi = new IngestionService(
        new MeasurementsRepository(db),
        new AlarmsRepository(db),
        new MonitorsRepository(db),
        live,
      );
      await restartedApi.handle('monitors/MON-001/vitals', payload(vitals({ sequence: 1, timestamp: at(60) })));

      expect(published.filter((e) => e.type === 'restart')).toHaveLength(1);
    });

    it('stores the values, including a disconnected sensor as null', async () => {
      await service.handle('monitors/MON-001/vitals', payload(vitals({ spo2: null })));

      const [row] = await db.select().from(measurements);
      expect(row).toMatchObject({ deviceId: 'MON-001', patientId: 'PAT-0001', spo2: null, temperature: 36.8 });
      expect(row.measuredAt.toISOString()).toBe('2026-12-17T10:00:00.000Z');
    });

    it('registers the monitor the first time it is seen', async () => {
      await service.handle('monitors/MON-001/vitals', payload(vitals()));
      await service.handle('monitors/MON-001/vitals', payload(vitals({ sequence: 2, timestamp: at(0.2) })));

      const rows = await db.select().from(monitors);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ deviceId: 'MON-001', patientId: 'PAT-0001', scenario: 'normal', sending: true });
    });
  });

  describe('alarms', () => {
    it('stores an alarm message received twice only once', async () => {
      const message = payload(alert());

      expect(await service.handle('monitors/MON-002/alerts', message)).toBe('stored');
      expect(await service.handle('monitors/MON-002/alerts', message)).toBe('duplicate');

      expect(await rowCount(alarmEvents)).toBe(1);
      expect(await rowCount(alarms)).toBe(1);
      expect(published.filter((e) => e.type === 'alarm')).toHaveLength(1);
    });

    it('merges raised and cleared into one alarm, with both details', async () => {
      await service.handle('monitors/MON-002/alerts', payload(alert()));
      await service.handle(
        'monitors/MON-002/alerts',
        payload(alert({ state: 'cleared', timestamp: at(30), value: 92, message: 'SpO2 back to normal' })),
      );

      const [row] = await db.select().from(alarms);
      expect(row).toMatchObject({ raisedValue: 88, clearedValue: 92, clearedMessage: 'SpO2 back to normal' });
      expect(row.raisedAt?.toISOString()).toBe(at(0));
      expect(row.clearedAt?.toISOString()).toBe(at(30));
      expect(await rowCount(alarmEvents)).toBe(2);
    });

    it('handles a cleared message arriving before its raised message', async () => {
      await service.handle('monitors/MON-002/alerts', payload(alert({ state: 'cleared', timestamp: at(30), value: 92 })));
      await service.handle('monitors/MON-002/alerts', payload(alert()));

      const [row] = await db.select().from(alarms);
      expect(row.raisedAt?.toISOString()).toBe(at(0));
      expect(row.clearedAt?.toISOString()).toBe(at(30));
    });
  });

  describe('invalid input', () => {
    it('keeps a malformed message for investigation instead of storing it', async () => {
      expect(await service.handle('monitors/MON-001/vitals', Buffer.from('not json'))).toBe('rejected');

      expect(await rowCount(measurements)).toBe(0);
      const [row] = await db.select().from(rejectedMessages);
      expect(row).toMatchObject({ topic: 'monitors/MON-001/vitals', payload: 'not json' });
    });

    it('ignores messages on unexpected topics', async () => {
      expect(await service.handle('monitors/MON-001/commands', payload({ command: 'stop' }))).toBe('ignored');
      expect(await rowCount(rejectedMessages)).toBe(0);
    });
  });

  it('lets storage errors propagate, so the message is not acknowledged', async () => {
    await close();
    await expect(service.handle('monitors/MON-001/vitals', payload(vitals()))).rejects.toThrow();
    ({ db, close } = await createTestDatabase()); // for afterEach
  });
});
