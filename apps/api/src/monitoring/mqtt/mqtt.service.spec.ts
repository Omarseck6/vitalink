import type { ConfigService } from '@nestjs/config';
import type { IngestionService } from '../ingestion/ingestion.service.js';
import { LiveEventsService } from '../live/live-events.js';
import { MqttService } from './mqtt.service.js';

describe('MqttService.processUntilStored (acknowledge only after storage)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function serviceWith(handle: IngestionService['handle']) {
    const handleMock = vi.fn(handle);
    const ingestion = { handle: handleMock } as unknown as IngestionService;
    const service = new MqttService({} as ConfigService, ingestion, new LiveEventsService());
    return { service, handle: handleMock };
  }

  it('resolves once the message is stored', async () => {
    const { service, handle } = serviceWith(async () => 'stored');
    await expect(service.processUntilStored('monitors/MON-001/vitals', '{}')).resolves.toBeUndefined();
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('retries with back-off while the database fails, and only then resolves', async () => {
    let failures = 3;
    const { service, handle } = serviceWith(async () => {
      if (failures-- > 0) throw new Error('database unavailable');
      return 'stored';
    });

    let settled = false;
    const done = service.processUntilStored('monitors/MON-001/vitals', '{}').then(() => (settled = true));

    await vi.advanceTimersByTimeAsync(250); // 1st retry
    await vi.advanceTimersByTimeAsync(500); // 2nd retry
    expect(settled).toBe(false); // still not acknowledged while storage fails
    await vi.advanceTimersByTimeAsync(1000); // 3rd retry succeeds
    await done;

    expect(settled).toBe(true);
    expect(handle).toHaveBeenCalledTimes(4);
  });

  it('never waits more than 5 s between retries', async () => {
    let failures = 10;
    const { service, handle } = serviceWith(async () => {
      if (failures-- > 0) throw new Error('database unavailable');
      return 'stored';
    });

    const done = service.processUntilStored('t', '{}');
    await vi.advanceTimersByTimeAsync(250 + 500 + 1000 + 2000 + 4000); // first 5 retries
    expect(handle).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(5000);
    expect(handle).toHaveBeenCalledTimes(7);
    await vi.advanceTimersByTimeAsync(5000 * 4);
    await done;
    expect(handle).toHaveBeenCalledTimes(11);
  });

  it('gives up without acknowledging when the API shuts down', async () => {
    const { service } = serviceWith(async () => {
      throw new Error('database unavailable');
    });

    const result = service.processUntilStored('t', '{}');
    const assertion = expect(result).rejects.toThrow(/left unacknowledged/);
    await service.onApplicationShutdown(); // no client: only sets the stopping flag
    await vi.advanceTimersByTimeAsync(250);
    await assertion;
  });
});
