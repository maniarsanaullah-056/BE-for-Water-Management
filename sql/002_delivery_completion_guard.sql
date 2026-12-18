CREATE OR REPLACE FUNCTION water_app.enforce_delivery_completion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  scheduled_text text;
  scheduled_day date;
  next_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.data->>'status' = 'Delivered' THEN
      RAISE EXCEPTION 'Completed delivery history cannot be deleted.' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  next_status := NEW.data->>'status';
  IF TG_OP = 'UPDATE' AND OLD.data->>'status' = 'Delivered' THEN
    IF NEW.data IS DISTINCT FROM OLD.data AND NOT (
      COALESCE(OLD.data->>'fulfillment' = 'Pickup', false)
      AND COALESCE(next_status = 'Cancelled', false)
      AND NULLIF(NEW.data->>'voidedAt', '') IS NOT NULL
      AND NULLIF(btrim(NEW.data->>'voidReason'), '') IS NOT NULL
      AND (NEW.data - 'status' - 'voidedAt' - 'voidReason') =
          (OLD.data - 'status' - 'voidedAt' - 'voidReason')
    ) THEN
      RAISE EXCEPTION 'Completed deliveries are locked.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF next_status = 'Delivered' THEN
    scheduled_text := NULLIF(NEW.data->>'date', '');
    IF scheduled_text IS NULL THEN
      RAISE EXCEPTION 'A delivery date is required before completion.' USING ERRCODE = '23514';
    END IF;
    IF scheduled_text ~ '^\d{4}-\d{2}-\d{2}$' THEN
      scheduled_day := scheduled_text::date;
    ELSE
      scheduled_day := (scheduled_text::timestamptz AT TIME ZONE 'Asia/Karachi')::date;
    END IF;
    IF scheduled_day > (now() AT TIME ZONE 'Asia/Karachi')::date THEN
      RAISE EXCEPTION 'A future delivery cannot be completed.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS delivery_completion_guard ON water_app.deliveries;
CREATE TRIGGER delivery_completion_guard
BEFORE INSERT OR UPDATE OR DELETE ON water_app.deliveries
FOR EACH ROW EXECUTE FUNCTION water_app.enforce_delivery_completion();
