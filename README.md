# Water Management backend

Node.js / Express API for the Water Management Next.js frontend. Supabase hosts the PostgreSQL database. There is no GitHub deployment or live-data import step in this project.

## Local setup (Windows)

1. Run `npm ci` in this folder.
2. Copy `.env.example` to `.env`. In Supabase, open **Connect** and supply the PostgreSQL URI in `DATABASE_URL` (not the API URL). Use the session pooler connection if your network cannot reach the direct host. The app requires verified TLS for remote databases; set `DATABASE_CA_FILE` to the Supabase CA certificate path if needed. Keep these values out of the browser, chat and GitHub.
3. Generate a one-time key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`, and set it as `ADMIN_SETUP_KEY` in the local `.env`.
4. On the intended Supabase project, run `npm run migrate`, then `npm run dev`. The API defaults to `http://127.0.0.1:5001`; `GET /api/health` checks database access and schema setup. The migration seeds only zero stock and settings, not demo customers.
5. Once, send JSON `{email,password,setupKey}` to `POST /api/auth/signup` with a password of at least 12 characters. Use a private local API client and do not save the setup key to any shared client collection. The database allows exactly one admin. Remove `ADMIN_SETUP_KEY` and restart after setup. Use `POST /api/auth/signin` subsequently with `{email,password}`. All writes accept JSON, including sign-out with `{}`.

## Frontend contract

- Use credentialed requests, e.g. `fetch(url, { credentials: 'include' })`. Keep hostnames consistent: do not mix localhost and 127.0.0.1. Production needs HTTPS and a same-site frontend and backend (or a same-origin reverse proxy). Set `FRONTEND_ORIGIN` to the exact web origin.
- `GET /api/auth/status`, `GET /api/auth/me`, `POST /api/auth/signout`.
- `GET /api/bootstrap` returns the same data collections as the frontend provider. Admin credentials and session tokens are never included.
- `POST /api/actions/:name` uses the existing frontend operation names. For creates use the item fields; for edits use `{id,data:{...}}`; for delete use `{id}`; status updates use `{id,status}`; pickup void uses `{id,reason,paymentReturned}`. Convert amount and quantity fields to JSON numbers. Calendar reads deliveries from bootstrap.
- `GET /api/reports/summary?start=YYYY-MM-DD&end=YYYY-MM-DD` returns dashboard metrics and payment channels in Pakistan business dates. These are recorded movements, not live bank balances.
- Refunds record ledger activity, not a transfer. Payments keep unique four-digit references for regular receipts and refunds; pickup receipts use the pickup ID, as in the frontend. Stock, balances, and financial side effects commit in one database transaction. PostgreSQL also prevents early completion and locks completed delivery history. Existing LocalStorage data is not uploaded, reset, or overwritten.
- Intentionally no public customer sign-up, demo reset endpoint, or remotely triggered bulk restore. Add reviewed data migration separately when needed. Frontend wiring and live Supabase validation are separate from the backend build.

## Testing

`npm test` starts Express locally and uses an isolated embedded PostgreSQL database with synthetic records. It does not read or modify Supabase or browser data.

Reference: [Supabase database connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres).

