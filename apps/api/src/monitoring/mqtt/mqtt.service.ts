import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { connect, type MqttClient } from 'mqtt';
import { topics, type Command } from '@starter/contracts';
import { IngestionService } from '../ingestion/ingestion.service.js';
import { LiveEventsService, type BrokerStatus } from '../live/live-events.js';

export class BrokerUnavailableError extends Error {
  constructor() {
    super('MQTT broker is not connected');
  }
}

const RETRY_BASE_DELAY_MS = 250;
const RETRY_MAX_DELAY_MS = 5_000;

/**
 * Connection to the simulator's broker.
 *
 * No-loss strategy:
 * - persistent session (clean: false + fixed client id) and QoS 1 subscriptions: while the API
 *   is down or disconnected, the broker keeps the messages for us and delivers them on reconnect;
 * - a message is acknowledged (PUBACK) only after IngestionService has committed it.
 *   mqtt.js sends the PUBACK when the handleMessage callback is called, and handles incoming
 *   messages one at a time, so a slow database naturally slows down consumption (back-pressure);
 * - storage errors are retried until they succeed; on shutdown the message is left
 *   unacknowledged and the broker redelivers it to the next session;
 * - redeliveries are harmless: storage is idempotent (unique indexes, ON CONFLICT DO NOTHING).
 */
@Injectable()
export class MqttService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(MqttService.name);
  private client: MqttClient | null = null;
  private stopping = false;
  private currentStatus: BrokerStatus = 'connecting';

  constructor(
    private readonly config: ConfigService,
    private readonly ingestion: IngestionService,
    private readonly live: LiveEventsService,
  ) {}

  get status(): BrokerStatus {
    return this.currentStatus;
  }

  onApplicationBootstrap(): void {
    // The broker keeps one session per client id: a second process using the same id (a test,
    // a second instance) would take the session over. Tests that boot the app turn MQTT off.
    if (this.config.get<string>('MQTT_ENABLED', 'true') === 'false') {
      this.logger.warn('MQTT disabled (MQTT_ENABLED=false): no ingestion');
      this.setStatus('disconnected');
      return;
    }
    const url = this.config.get<string>('MQTT_URL', 'mqtt://localhost:1883');
    const clientId = this.config.get<string>('MQTT_CLIENT_ID', 'vitalink-api');

    // Connection runs in the background: the API serves stored data even if the broker is down.
    const client = connect(url, {
      clientId,
      clean: false,
      protocolVersion: 4,
      keepalive: 30,
      reconnectPeriod: 2_000,
      connectTimeout: 10_000,
    });

    client.handleMessage = (packet, callback) => {
      this.processUntilStored(packet.topic, packet.payload).then(
        () => callback(),
        (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))),
      );
    };

    client.on('connect', (connack) => {
      this.logger.log(`Connected to ${url} as ${clientId} (session present: ${connack.sessionPresent})`);
      this.setStatus('connected');
      client.subscribe([topics.allVitals, topics.allAlerts], { qos: 1 }, (error) => {
        if (error) this.logger.error('Subscription failed', error.stack);
      });
    });
    client.on('reconnect', () => this.setStatus('connecting'));
    client.on('close', () => this.setStatus('disconnected'));
    client.on('error', (error) => this.logger.error(`MQTT error: ${error.message}`));

    this.client = client;
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    // Messages being processed are not acknowledged: the broker redelivers them next time.
    await this.client?.endAsync(true);
  }

  /** Publishes a command (QoS 1) and resolves once the broker has acknowledged it. */
  async publishCommand(deviceId: string, command: Command): Promise<void> {
    if (!this.client?.connected) throw new BrokerUnavailableError();
    await this.client.publishAsync(topics.commands(deviceId), JSON.stringify(command), { qos: 1 });
  }

  /**
   * Stores the message, retrying with exponential back-off until it succeeds.
   * Resolving means "safe to acknowledge"; rejecting means "do not acknowledge".
   */
  async processUntilStored(topic: string, payload: Buffer | string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      if (this.stopping) throw new Error('Shutting down: message left unacknowledged');
      try {
        await this.ingestion.handle(topic, payload);
        if (attempt > 0) this.logger.log(`Message on ${topic} stored after ${attempt} retries`);
        return;
      } catch (error) {
        const delay = Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS);
        this.logger.error(
          `Could not store a message on ${topic} (attempt ${attempt + 1}), retrying in ${delay} ms`,
          error instanceof Error ? error.stack : String(error),
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  private setStatus(status: BrokerStatus): void {
    if (status === this.currentStatus) return;
    if (status === 'disconnected' && !this.stopping) this.logger.warn('Disconnected from the MQTT broker');
    this.currentStatus = status;
    this.live.publish({ type: 'broker', data: { status } });
  }
}
