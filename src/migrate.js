import { readFile, readdir } from 'node:fs/promises';
import { database } from './db.js';
const pool = database();
const client = await pool.connect().catch(async (e) => { await pool.end(); throw e; });
try {
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(187347, 21001)");
  const directory = new URL('../sql/',import.meta.url);
  for(const file of (await readdir(directory)).filter(name=>/^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort()){
    await client.query(await readFile(new URL(file,directory),'utf8'));
  }
  await client.query('COMMIT');
  console.log('Water Management schema ready.');
} catch (e) { await client.query('ROLLBACK'); throw e; }
finally { client.release(); await pool.end(); }

