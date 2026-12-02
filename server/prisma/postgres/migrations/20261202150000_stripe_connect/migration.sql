CREATE TABLE "stripe_connections" (
  "organization_id" TEXT PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "account_id" TEXT NOT NULL UNIQUE,
  "mode" TEXT NOT NULL,
  "charges_enabled" BOOLEAN NOT NULL DEFAULT false,
  "details_submitted" BOOLEAN NOT NULL DEFAULT false,
  "connected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "stripe_oauth_states" (
  "state_hash" TEXT PRIMARY KEY,
  "organization_id" TEXT NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "user_id" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "stripe_oauth_states_organization_id_expires_at_idx" ON "stripe_oauth_states"("organization_id", "expires_at");
ALTER TABLE "reservation_payment_links" ADD COLUMN "stripe_account_id" TEXT;
ALTER TABLE "booking_payments" ADD COLUMN "stripe_account_id" TEXT;
