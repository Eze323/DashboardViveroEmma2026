BEGIN;

ALTER TABLE sales ADD COLUMN IF NOT EXISTS idempotency_key uuid;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS payment_method varchar(20);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS billing_error text;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS billing_outcome_uncertain boolean NOT NULL DEFAULT false;

UPDATE sales
SET payment_method = 'other'
WHERE payment_method IS NULL;

ALTER TABLE sales ALTER COLUMN payment_method SET DEFAULT 'cash';
ALTER TABLE sales ALTER COLUMN payment_method SET NOT NULL;
ALTER TABLE sales ALTER COLUMN billing_status SET DEFAULT 'not_invoiced';

UPDATE sales SET billing_status = 'not_invoiced' WHERE billing_status = 'unbilled';
UPDATE sales SET billing_status = 'pending' WHERE billing_status = 'processing';
UPDATE sales SET billing_status = 'issued' WHERE billing_status = 'billed';
UPDATE sales
SET billing_status = 'error', billing_outcome_uncertain = true
WHERE billing_status = 'unknown';

CREATE UNIQUE INDEX IF NOT EXISTS sales_idempotency_key_unique
  ON sales (idempotency_key);

COMMIT;
