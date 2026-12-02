CREATE TABLE "devis" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL DEFAULT 'org_historical_broceliande',
  "numero_devis" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "selected_proposal_id" TEXT,
  "content_json" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "devis_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "devis_org_numero_key" ON "devis"("organization_id", "numero_devis");
CREATE INDEX "devis_org_updated_idx" ON "devis"("organization_id", "updated_at");

CREATE TABLE "catalog_items" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL DEFAULT 'org_historical_broceliande',
  "label" TEXT NOT NULL,
  "unit" TEXT NOT NULL DEFAULT 'unité',
  "unit_price" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_items_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "catalog_items_org_active_label_idx" ON "catalog_items"("organization_id", "active", "label");
