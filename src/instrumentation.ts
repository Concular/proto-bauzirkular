/**
 * Runs once when the server starts: logs missing Concore settings instead of failing later, and
 * opens the prototype's SQLite database (applying pending migrations) so problems show up at once.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { reportConcoreConfig } = await import('@/server/concore/config');
    reportConcoreConfig();
    const { reportDatabase } = await import('@/server/db/client');
    reportDatabase();
  }
}
