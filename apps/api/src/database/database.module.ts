import { Global, Inject, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { DATABASE, MIGRATIONS_FOLDER, type Database } from './database.js';
import * as schema from './schema.js';

const PG_POOL = Symbol('PG_POOL');

function connectionString(config: ConfigService): string {
  const url = config.get<string>('DATABASE_URL');
  if (url) return url;
  const user = config.get<string>('DB_USER', 'starter');
  const password = config.get<string>('DB_PASSWORD', 'starter');
  const host = config.get<string>('DB_HOST', 'localhost');
  const port = config.get<string>('DB_PORT', '5432');
  const name = config.get<string>('DB_NAME', 'starter');
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${name}`;
}

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const pool = new Pool({
          connectionString: connectionString(config),
          max: 10,
          // Fail fast when PostgreSQL is unreachable or stuck: HTTP calls answer with the generic
          // error instead of hanging, and ingestion moves on to its retry loop.
          connectionTimeoutMillis: 5_000,
          query_timeout: 10_000,
        });
        // An idle client losing its connection must not crash the process: the pool replaces it.
        pool.on('error', (error) => new Logger('Database').error('Idle PostgreSQL client error', error.stack));
        return pool;
      },
    },
    {
      provide: DATABASE,
      inject: [PG_POOL],
      useFactory: async (pool: Pool): Promise<Database> => {
        const db = drizzle(pool, { schema });
        // Schema changes are applied before anything reads or writes, including MQTT ingestion.
        await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
        new Logger('Database').log('Migrations applied');
        return db as unknown as Database;
      },
    },
  ],
  exports: [DATABASE],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
