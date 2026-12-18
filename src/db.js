import pg from 'pg';
import { readFileSync } from 'node:fs';
export function database() {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in the backend .env file.');
  const url = new URL(process.env.DATABASE_URL);
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  for (const p of ['sslmode','ssl','sslcert','sslkey','sslrootcert']) url.searchParams.delete(p);
  const ssl = local ? false : { rejectUnauthorized: true, ...(process.env.DATABASE_CA_FILE ? { ca: readFileSync(process.env.DATABASE_CA_FILE,'utf8') } : {}) };
  return new pg.Pool({ connectionString: url.toString(), ssl, max: 5, connectionTimeoutMillis: 5000, statement_timeout: 15000, idle_in_transaction_session_timeout: 20000 });
}

