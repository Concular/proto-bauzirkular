// No `import 'server-only'` here, on purpose: drizzle-kit loads this file outside Next.js to
// generate migrations, and `server-only` throws there. It only declares tables; the connection
// lives in ./client.ts, which is server-only. scripts/check-server-boundary.mjs knows this file.
//
// PATTERN: data Concore does not have. Keep it small:
// - Reference Concore records by their id (`productId`); never copy Concore data in here.
// - Every row carries the scope it belongs to (`scope`, see ./scope.ts), and every query filters on it.
// - Change a table → `npm run db:generate` → commit the new file in drizzle/. The server applies
//   pending migrations when it starts.
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const productNotes = sqliteTable(
  'product_notes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    scope: text('scope').notNull(),
    productId: text('product_id').notNull(),
    body: text('body').notNull(),
    authorName: text('author_name'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('product_notes_scope_product_idx').on(table.scope, table.productId)],
);
