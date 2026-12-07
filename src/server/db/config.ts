import 'server-only';
import { isAbsolute, resolve } from 'node:path';

/**
 * Where the prototype's own SQLite database lives. The only place that reads DATABASE_PATH.
 *
 * Unset → `./data/app.db` (relative to where the server runs; gitignored). In the Docker image
 * it is `/data/app.db`, the path Litestream backs up (see docker/litestream.yml).
 */
export function databasePath(): string {
  const raw = process.env.DATABASE_PATH?.trim() || './data/app.db';
  // turbopackIgnore: a runtime path, not a file to bundle. Without it `next build` traces the
  // whole project into .next/standalone.
  return isAbsolute(raw) ? raw : resolve(/*turbopackIgnore: true*/ process.cwd(), raw);
}

/** Drizzle migrations (`npm run db:generate` writes them). Copied next to server.js in the image. */
export function migrationsFolder(): string {
  return resolve(/*turbopackIgnore: true*/ process.cwd(), 'drizzle');
}
