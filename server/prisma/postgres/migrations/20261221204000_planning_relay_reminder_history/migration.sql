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
  "attempted_at" TIMESTAMP(3) NOT NULL,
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
  config.value->>'id', delivery.key, worker.nom,
  delivery.value->>'date', (delivery.value->>'attempts')::integer,
  (delivery.value->>'attempted_at')::timestamptz AT TIME ZONE 'UTC',
  delivery.value->>'status', left(delivery.value->>'error', 300)
FROM "planning_relay_periods" AS period
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(period.sms_configs) = 'array' THEN period.sms_configs ELSE '[]'::jsonb END
) AS config(value)
CROSS JOIN LATERAL jsonb_each(
  CASE WHEN jsonb_typeof(config.value->'delivery_state') = 'object'
    THEN config.value->'delivery_state' ELSE '{}'::jsonb END
) AS delivery(key, value)
LEFT JOIN "planning_relay_workers" AS worker
  ON worker.id = delivery.key AND worker.organization_id = period.organization_id
WHERE config.value->>'id' IS NOT NULL
  AND delivery.value->>'status' IN ('sent', 'failed', 'uncertain')
  AND delivery.value->>'attempts' ~ '^[1-3]$'
  AND delivery.value->>'date' ~ '^\d{4}-\d{2}-\d{2}$'
  AND delivery.value->>'attempted_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$';
