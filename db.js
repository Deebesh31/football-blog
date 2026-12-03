'use strict';

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const suppliedConnectionString = process.env.SUPABASE_DB_URL;
let connectionString = suppliedConnectionString;
let configured = false;
let connected = false;
let pool;

if (connectionString) {
  let parsed;
  try { parsed = new URL(connectionString); } catch { throw new Error('SUPABASE_DB_URL must be a valid PostgreSQL connection URL.'); }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) throw new Error('SUPABASE_DB_URL must use the postgres:// or postgresql:// protocol.');
  const sslMode = parsed.searchParams.get('sslmode');
  if (!sslMode || ['prefer', 'require', 'verify-ca'].includes(sslMode)) parsed.searchParams.set('sslmode', 'verify-full');
  if (parsed.searchParams.get('sslmode') !== 'verify-full') throw new Error('SUPABASE_DB_URL must use sslmode=verify-full.');
  if (process.env.SUPABASE_SSL_CA) {
    const caPath = path.resolve(process.env.SUPABASE_SSL_CA);
    if (!fs.existsSync(caPath) || !fs.statSync(caPath).isFile()) throw new Error('SUPABASE_SSL_CA must point to the CA certificate file downloaded from Supabase.');
    parsed.searchParams.set('sslrootcert', caPath);
  }
  connectionString = parsed.toString();
  pool = new Pool({
    connectionString,
    max: Number(process.env.DB_POOL_MAX) || 8,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    query_timeout: 15000,
  });
  configured = true;
}

async function query(text, params) {
  if (!pool) throw new Error('Supabase is not configured. Add SUPABASE_DB_URL to .env.');
  return pool.query(text, params);
}

async function transaction(action) {
  if (!pool) throw new Error('Supabase is not configured. Add SUPABASE_DB_URL to .env.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function connect() {
  if (!pool) return false;
  const result = await pool.query("SELECT to_regclass('public.profiles') AS profiles, to_regclass('public.articles') AS articles");
  if (!result.rows[0].profiles || !result.rows[0].articles) throw new Error('Supabase is reachable, but the Goalpost Gazette schema is missing. Run supabase/schema.sql in the Supabase SQL Editor.');
  connected = true;
  return true;
}

function isConfigured() { return configured; }
function isConnected() { return connected; }
async function close() { if (pool) await pool.end(); }

module.exports = { query, transaction, connect, close, isConfigured, isConnected };
