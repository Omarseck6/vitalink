import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { MonitoringModule } from './monitoring/monitoring.module.js';

/**
 * DatabaseModule (Drizzle + node-postgres, migrations at start-up) and MonitoringModule
 * (MQTT ingestion, REST API, live stream). Settings come from environment variables
 * (see .env.example).
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    DatabaseModule,
    HealthModule,
    MonitoringModule,
  ],
})
export class AppModule {}
