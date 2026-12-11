CREATE TABLE "gite_compositions" (
    "organization_id" TEXT NOT NULL,
    "virtual_gite_id" TEXT NOT NULL,
    "component_gite_id" TEXT NOT NULL,

    CONSTRAINT "gite_compositions_pkey" PRIMARY KEY ("organization_id", "virtual_gite_id", "component_gite_id"),
    CONSTRAINT "gite_compositions_distinct_gites" CHECK ("virtual_gite_id" <> "component_gite_id"),
    CONSTRAINT "gite_compositions_virtual_gite_id_organization_id_fkey" FOREIGN KEY ("virtual_gite_id", "organization_id") REFERENCES "gites" ("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gite_compositions_component_gite_id_organization_id_fkey" FOREIGN KEY ("component_gite_id", "organization_id") REFERENCES "gites" ("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "gite_compositions_organization_id_component_gite_id_idx"
    ON "gite_compositions"("organization_id", "component_gite_id");
