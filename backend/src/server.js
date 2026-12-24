const env = require('./config/env');
const { pool } = require('./db/pool');
const app = require('./app');

async function start() {
  try {
    await pool.query('SELECT 1');
    console.log('[PostgreSQL] Connected successfully.');
  } catch (err) {
    console.warn('[PostgreSQL] Initial connection warning:', err.message);
    console.warn('Ensure PostgreSQL is running and run `npm run db:init` before using database routes.');
  }

  app.listen(env.port, () => {
    console.log(`[Server] Secure Fee Receipt API running at http://localhost:${env.port}`);
    console.log(`[eidStack] Base URL: ${env.eidstackBaseUrl}`);
    console.log(`[eidStack] API Key configured: ${env.eidstackApiKey ? 'YES (server-side)' : 'NO (set EIDSTACK_API_KEY in backend/.env)'}`);
  });
}

start();
