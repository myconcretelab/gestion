CREATE UNIQUE INDEX "planning_relay_periods_id_org_key"
  ON "planning_relay_periods"("id", "organization_id");

CREATE TABLE "planning_relay_reminder_attempts" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organization_id" TEXT NOT NULL,
  "period_id" TEXT NOT NULL,
  "config_id" TEXT NOT NULL,
  "worker_id" TEXT NOT NULL,
  "recipient_name" TEXT,
  "channel" TEXT,
  "target_date" TEXT NOT NULL,
  "attempt_number" INTEGER NOT NULL,
  "attempted_at" DATETIME NOT NULL,
  "status" TEXT NOT NULL,
  "error" TEXT,
  CONSTRAINT "planning_relay_reminder_attempts_period_id_organization_id_fkey"
    FOREIGN KEY ("period_id", "organization_id")
    REFERENCES "planning_relay_periods"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "planning_relay_reminder_attempt_key"
  ON "planning_relay_reminder_attempts"("organization_id", "period_id", "config_id", "target_date", "worker_id", "attempt_number");

CREATE INDEX "planning_relay_reminder_history_idx"
  ON "planning_relay_reminder_attempts"("organization_id", "period_id", "attempted_at", "id");

-- Restore the last recorded result per recipient. Older entries lack a recorded channel.
INSERT INTO "planning_relay_reminder_attempts" (
  "id", "organization_id", "period_id", "config_id", "worker_id", "recipient_name",
  "target_date", "attempt_number", "attempted_at", "status", "error"
)
SELECT
  'legacy-' || row_number() OVER (), period.organization_id, period.id,
  json_extract(config.value, '$.id'), delivery.key, worker.nom,
  json_extract(delivery.value, '$.date'), json_extract(delivery.value, '$.attempts'),
  json_extract(delivery.value, '$.attempted_at'), json_extract(delivery.value, '$.status'),
  substr(json_extract(delivery.value, '$.error'), 1, 300)
FROM "planning_relay_periods" AS period
CROSS JOIN json_each(CASE WHEN json_valid(period.sms_configs) THEN period.sms_configs ELSE '[]' END) AS config
CROSS JOIN json_each(CASE WHEN config.type = 'object' THEN json_extract(config.value, '$.delivery_state') END) AS delivery
LEFT JOIN "planning_relay_workers" AS worker
  ON worker.id = delivery.key AND worker.organization_id = period.organization_id
WHERE json_extract(config.value, '$.id') IS NOT NULL
  AND json_extract(delivery.value, '$.status') IN ('sent', 'failed', 'uncertain')
  AND json_type(delivery.value, '$.attempts') = 'integer'
  AND date(json_extract(delivery.value, '$.date')) IS NOT NULL
  AND datetime(json_extract(delivery.value, '$.attempted_at')) IS NOT NULL;
