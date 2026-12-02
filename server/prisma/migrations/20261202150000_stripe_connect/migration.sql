CREATE TABLE "stripe_connections" (
  "organization_id" TEXT NOT NULL PRIMARY KEY,
  "account_id" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "charges_enabled" BOOLEAN NOT NULL DEFAULT false,
  "details_submitted" BOOLEAN NOT NULL DEFAULT false,
  "connected_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" DATETIME NOT NULL,
  CONSTRAINT "stripe_connections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "stripe_connections_account_id_key" ON "stripe_connections"("account_id");
CREATE TABLE "stripe_oauth_states" (
  "state_hash" TEXT NOT NULL PRIMARY KEY,
  "organization_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "expires_at" DATETIME NOT NULL,
  CONSTRAINT "stripe_oauth_states_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "stripe_oauth_states_organization_id_expires_at_idx" ON "stripe_oauth_states"("organization_id", "expires_at");
ALTER TABLE "reservation_payment_links" ADD COLUMN "stripe_account_id" TEXT;
ALTER TABLE "booking_payments" ADD COLUMN "stripe_account_id" TEXT;
