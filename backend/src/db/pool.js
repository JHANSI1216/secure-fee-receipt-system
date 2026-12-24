const { Pool } = require('pg');
const env = require('../config/env');

function shouldUseSsl(connectionString) {
  if (String(process.env.PGSSL || '').toLowerCase() === 'true') return true;
  if (!connectionString) return false;
  if (connectionString.includes('sslmode=require')) return true;
  return !connectionString.includes('localhost') && !connectionString.includes('127.0.0.1');
}

const poolConfig = env.databaseUrl
  ? {
      connectionString: env.databaseUrl,
      ...(shouldUseSsl(env.databaseUrl) ? { ssl: { rejectUnauthorized: false } } : {}),
    }
  : {
      host: env.pgHost,
      port: env.pgPort,
      database: env.pgDatabase,
      user: env.pgUser,
      password: env.pgPassword,
    };

const pool = new Pool({
  ...poolConfig,
  max: 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('[PostgreSQL] Unexpected idle client error:', err.message);
});

async function query(text, params) {
  return pool.query(text, params);
}

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, withTransaction };
