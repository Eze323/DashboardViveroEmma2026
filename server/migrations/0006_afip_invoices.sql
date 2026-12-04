BEGIN;

ALTER TABLE sales ADD COLUMN IF NOT EXISTS invoice_type integer;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS point_of_sale integer;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS invoice_number bigint;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS invoice_date date;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS customer_fiscal_address text;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS customer_iva_condition varchar(50);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS doc_type integer;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS doc_number varchar(20);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS net_amount numeric(12, 2);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS vat_amount numeric(12, 2);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS cae varchar(20);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS cae_expiration date;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS billing_status varchar(20) NOT NULL DEFAULT 'unbilled';

UPDATE sales SET billing_status = 'unbilled' WHERE billing_status IS NULL;
ALTER TABLE sales ALTER COLUMN billing_status SET NOT NULL;

ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS invoice_net_amount numeric(12, 2);
ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS invoice_vat_amount numeric(12, 2);

CREATE UNIQUE INDEX IF NOT EXISTS sales_authorized_invoice_unique
  ON sales (point_of_sale, invoice_type, invoice_number)
  WHERE cae IS NOT NULL;

COMMIT;