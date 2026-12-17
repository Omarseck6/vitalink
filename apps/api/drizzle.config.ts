import { defineConfig } from 'drizzle-kit';

// Generates SQL migrations from src/database/schema.ts: npm run db:generate -w @starter/api
// The API applies them automatically at start-up.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://starter:starter@localhost:5432/starter',
  },
});
