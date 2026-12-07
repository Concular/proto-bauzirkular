import { defineConfig } from 'drizzle-kit';

// drizzle-kit only (generate migrations, studio). The app reads DATABASE_PATH in
// src/server/db/config.ts and applies the migrations in drizzle/ when the server starts.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/server/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_PATH || './data/app.db' },
});
