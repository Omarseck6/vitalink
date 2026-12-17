import type { Database } from '../database/database.js';
import type { MqttService } from '../monitoring/mqtt/mqtt.service.js';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  const controller = (dbUp: boolean, broker: MqttService['status']) =>
    new HealthController(
      { execute: () => (dbUp ? Promise.resolve([]) : Promise.reject(new Error('down'))) } as unknown as Database,
      { status: broker } as MqttService,
    );

  it('reports ok when the database and the broker are reachable', async () => {
    expect(await controller(true, 'connected').check()).toMatchObject({
      status: 'ok',
      database: 'up',
      broker: 'connected',
    });
  });

  it('reports degraded when a dependency is down', async () => {
    expect(await controller(false, 'connected').check()).toMatchObject({ status: 'degraded', database: 'down' });
    expect(await controller(true, 'disconnected').check()).toMatchObject({ status: 'degraded', broker: 'disconnected' });
  });
});
