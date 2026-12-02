CREATE TABLE "devis" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organization_id" TEXT NOT NULL DEFAULT 'org_historical_broceliande',
  "numero_devis" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "selected_proposal_id" TEXT,
  "content_json" TEXT NOT NULL,
  "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "devis_org_numero_key" ON "devis"("organization_id", "numero_devis");
CREATE INDEX "devis_org_updated_idx" ON "devis"("organization_id", "updated_at");

CREATE TABLE "catalog_items" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organization_id" TEXT NOT NULL DEFAULT 'org_historical_broceliande',
  "label" TEXT NOT NULL,
  "unit" TEXT NOT NULL DEFAULT 'unité',
  "unit_price" REAL NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT 1,
  "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "catalog_items_org_active_label_idx" ON "catalog_items"("organization_id", "active", "label");
