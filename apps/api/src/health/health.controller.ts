import { Controller, Get, Inject } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.js';
import type { BrokerStatus } from '../monitoring/live/live-events.js';
import { MqttService } from '../monitoring/mqtt/mqtt.service.js';

export interface HealthStatus {
  /** ok: every dependency is reachable; degraded: the API runs but one of them is not. */
  status: 'ok' | 'degraded';
  database: 'up' | 'down';
  broker: BrokerStatus;
  uptimeSeconds: number;
  timestamp: string;
}

@Controller('health')
export class HealthController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly mqtt: MqttService,
  ) {}

  /** Always 200 while the process is up (liveness); the body tells which dependency is down. */
  @Get()
  async check(): Promise<HealthStatus> {
    const database = await this.db.execute(sql`select 1`).then(
      () => 'up' as const,
      () => 'down' as const,
    );
    const broker = this.mqtt.status;
    return {
      status: database === 'up' && broker === 'connected' ? 'ok' : 'degraded',
      database,
      broker,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}
