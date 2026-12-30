ALTER TABLE "intervenant_hour_entries" ADD COLUMN "reservation_id" TEXT
  CONSTRAINT "intervenant_hour_entries_reservation_id_fkey"
  REFERENCES "reservations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Recover the explicit reservation link of existing timed tasks.
UPDATE "intervenant_hour_entries" AS hours
SET "reservation_id" = task."reservation_id"
FROM "action_tasks" AS task
JOIN "reservations" AS reservation
  ON reservation."id" = task."reservation_id" AND reservation."organization_id" = task."organization_id"
WHERE hours."id" = 'action-task:' || task."id"
  AND hours."organization_id" = task."organization_id";

CREATE INDEX "intervenant_hours_org_reservation_idx"
  ON "intervenant_hour_entries"("organization_id", "reservation_id");

CREATE INDEX "user_interventions_org_reservation_idx"
  ON "user_interventions"("organization_id", "reservation_id");
