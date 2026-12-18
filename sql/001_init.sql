CREATE SCHEMA IF NOT EXISTS water_app;
REVOKE ALL ON SCHEMA water_app FROM PUBLIC;
CREATE TABLE IF NOT EXISTS water_app.admin (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS water_app.sessions (
  token_hash text PRIMARY KEY,
  admin_id boolean NOT NULL DEFAULT true REFERENCES water_app.admin(singleton) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS water_sessions_expiry ON water_app.sessions(expires_at);
CREATE TABLE IF NOT EXISTS water_app.state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  settings jsonb NOT NULL DEFAULT '{"price12":220,"price19":350,"currency":"PKR","currencySymbol":"Rs."}'
);
INSERT INTO water_app.state DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS water_app.customers (
  id text PRIMARY KEY, data jsonb NOT NULL CHECK (data->>'id' = id)
);
CREATE TABLE IF NOT EXISTS water_app.riders (
  id text PRIMARY KEY, data jsonb NOT NULL CHECK (data->>'id' = id)
);
CREATE TABLE IF NOT EXISTS water_app.deliveries (
  id text PRIMARY KEY, data jsonb NOT NULL CHECK (data->>'id' = id),
  customer_id text GENERATED ALWAYS AS (data->>'customerId') STORED NOT NULL REFERENCES water_app.customers,
  rider_id text GENERATED ALWAYS AS (NULLIF(data->>'riderId','')) STORED REFERENCES water_app.riders,
  status text GENERATED ALWAYS AS (data->>'status') STORED NOT NULL CHECK (status IN ('Pending','Assigned','In Progress','Delivered','Cancelled')),
  CHECK (rider_id IS NOT NULL OR data->>'fulfillment' IS NOT DISTINCT FROM 'Pickup')
);
CREATE INDEX IF NOT EXISTS water_delivery_customer ON water_app.deliveries(customer_id);
CREATE INDEX IF NOT EXISTS water_delivery_rider ON water_app.deliveries(rider_id);
CREATE TABLE IF NOT EXISTS water_app.payments (
  id text PRIMARY KEY, data jsonb NOT NULL CHECK (data->>'id' = id),
  customer_id text GENERATED ALWAYS AS (data->>'customerId') STORED NOT NULL REFERENCES water_app.customers,
  rider_id text GENERATED ALWAYS AS (NULLIF(data->>'receivedByRiderId','')) STORED REFERENCES water_app.riders,
  pickup_id text GENERATED ALWAYS AS (NULLIF(data->>'pickupId','')) STORED REFERENCES water_app.deliveries,
  reference text GENERATED ALWAYS AS (data->>'reference') STORED NOT NULL UNIQUE,
  amount numeric GENERATED ALWAYS AS ((data->>'amount')::numeric) STORED NOT NULL CHECK (amount <> 0 AND scale(amount) <= 2)
);
CREATE INDEX IF NOT EXISTS water_payment_customer ON water_app.payments(customer_id);
CREATE INDEX IF NOT EXISTS water_payment_rider ON water_app.payments(rider_id);
CREATE TABLE IF NOT EXISTS water_app.expenses (
  id text PRIMARY KEY, data jsonb NOT NULL CHECK (data->>'id' = id),
  pickup_id text GENERATED ALWAYS AS (NULLIF(data->>'pickupId','')) STORED REFERENCES water_app.deliveries,
  amount numeric GENERATED ALWAYS AS ((data->>'amount')::numeric) STORED NOT NULL CHECK (amount <> 0 AND scale(amount) <= 2)
);
CREATE TABLE IF NOT EXISTS water_app.inventory (
  id text PRIMARY KEY CHECK (id IN ('12L','19L')),
  data jsonb NOT NULL CHECK (data->>'size' = id),
  CHECK (((data->>'fullAvailable')::integer) >= 0 AND ((data->>'emptyAvailable')::integer) >= 0 AND ((data->>'withRiders')::integer) >= 0)
);
INSERT INTO water_app.inventory(id,data)
SELECT size, jsonb_build_object('size',size,'totalFull',0,'totalEmpty',0,'fullAvailable',0,'emptyAvailable',0,'withRiders',0,'damaged',0,'missing',0)
FROM (VALUES ('12L'),('19L')) AS t(size)
ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS water_app.stock_movements (
  id text PRIMARY KEY, data jsonb NOT NULL CHECK (data->>'id'=id)
);
CREATE TABLE IF NOT EXISTS water_app.notifications (
  id text PRIMARY KEY, data jsonb NOT NULL CHECK (data->>'id'=id)
);
REVOKE ALL ON ALL TABLES IN SCHEMA water_app FROM PUBLIC;

