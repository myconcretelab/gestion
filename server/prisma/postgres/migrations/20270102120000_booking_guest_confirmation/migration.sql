ALTER TABLE "gites" ADD COLUMN "booking_terms_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "gites" ADD COLUMN "booking_deposit_required" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "booking_requests" ADD COLUMN "guest_code" TEXT;
ALTER TABLE "booking_requests" ADD COLUMN "guest_terms_version" TEXT;
ALTER TABLE "booking_requests" ADD COLUMN "guest_terms_accepted_at" TIMESTAMP(3);
ALTER TABLE "booking_requests" ADD COLUMN "required_deposit_cents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "booking_requests" ADD COLUMN "offline_deposit_at" TIMESTAMP(3);
ALTER TABLE "booking_requests" ADD COLUMN "offline_deposit_method" TEXT;
CREATE UNIQUE INDEX "booking_requests_guest_code_key" ON "booking_requests"("guest_code");
