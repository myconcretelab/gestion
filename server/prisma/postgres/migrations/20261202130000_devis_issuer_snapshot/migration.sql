ALTER TABLE "devis" ADD COLUMN "issuer_snapshot_json" JSONB NOT NULL DEFAULT '{}'::jsonb;
