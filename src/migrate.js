import { readFile } from 'node:fs/promises';
import { database } from './db.js';
const pool = database();
const client = await pool.connect().catch(async (e) => { await pool.end(); throw e; });
try {
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(187347, 21001)");
  await client.query(await readFile(new URL('../sql/001_init.sql',import.meta.url),'utf8'));
  await client.query('COMMIT');
  console.log('Water Management schema ready.');
} catch (e) { await client.query('ROLLBACK'); throw e; }
finally { client.release(); await pool.end(); }

