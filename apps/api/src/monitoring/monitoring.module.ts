import { Module } from '@nestjs/common';
import { AlarmsController } from './api/alarms.controller.js';
import { MonitorsController } from './api/monitors.controller.js';
import { MonitorsService } from './api/monitors.service.js';
import { IngestionService } from './ingestion/ingestion.service.js';
import { LiveController } from './live/live.controller.js';
import { LiveEventsService } from './live/live-events.js';
import { MqttService } from './mqtt/mqtt.service.js';
import { AlarmsRepository } from './persistence/alarms.repository.js';
import { MeasurementsRepository } from './persistence/measurements.repository.js';
import { MonitorsRepository } from './persistence/monitors.repository.js';

@Module({
  controllers: [MonitorsController, AlarmsController, LiveController],
  providers: [
    MeasurementsRepository,
    AlarmsRepository,
    MonitorsRepository,
    LiveEventsService,
    IngestionService,
    MqttService,
    MonitorsService,
  ],
  exports: [MqttService],
})
export class MonitoringModule {}
