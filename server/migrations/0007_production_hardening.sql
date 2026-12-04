BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS sales_billing_status_idx
  ON sales (billing_status)
  WHERE deleted_at IS NULL;

COMMIT;
