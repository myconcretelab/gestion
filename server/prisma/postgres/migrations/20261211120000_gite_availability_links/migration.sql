CREATE UNIQUE INDEX "gites_id_organization_id_key" ON "gites"("id", "organization_id");

CREATE TABLE "gite_availability_links" (
    "organization_id" TEXT NOT NULL,
    "first_gite_id" TEXT NOT NULL,
    "second_gite_id" TEXT NOT NULL,

    CONSTRAINT "gite_availability_links_pkey" PRIMARY KEY ("organization_id", "first_gite_id", "second_gite_id"),
    CONSTRAINT "gite_availability_links_order_check" CHECK ("first_gite_id" COLLATE "C" < "second_gite_id" COLLATE "C"),
    CONSTRAINT "gite_availability_links_first_gite_id_organization_id_fkey" FOREIGN KEY ("first_gite_id", "organization_id") REFERENCES "gites" ("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gite_availability_links_second_gite_id_organization_id_fkey" FOREIGN KEY ("second_gite_id", "organization_id") REFERENCES "gites" ("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "gite_availability_links_organization_id_second_gite_id_idx"
    ON "gite_availability_links"("organization_id", "second_gite_id");
