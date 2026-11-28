ALTER TABLE "gites" ADD COLUMN "booking_contract_required" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "booking_requests" ADD COLUMN "contract_required" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "contrats" ADD COLUMN "booking_request_id" TEXT REFERENCES "booking_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "contrats_booking_request_id_key" ON "contrats"("booking_request_id");
ALTER TABLE "booking_payments" ADD COLUMN "terms_required" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "booking_payments" ADD COLUMN "terms_accepted_at" TIMESTAMP(3);
