ALTER TABLE "reservation_recorded_payments" ADD COLUMN "source_invoice_id" TEXT
  CONSTRAINT "recorded_payments_source_invoice_fkey" REFERENCES "factures" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "recorded_payments_source_invoice_active_idx"
  ON "reservation_recorded_payments" ("source_invoice_id", "voided_at");
