import type { Reservation } from "@prisma/client";
import { getBookingSource } from "@contrats/shared";
import prisma, { type TenantTransactionClient } from "../db/prisma.js";
import { encodeJsonField, fromJsonString } from "../utils/jsonFields.js";
import { shouldExportReservationToIcal } from "../utils/reservationOrigin.js";
import { getOrganizationId } from "./organizationContext.js";

const DELETED_STAY_ACTION = "ical.exported_direct_stay_deleted";
const AIRBNB_CACHE_WINDOW_MS = 48 * 60 * 60 * 1000;

export const getIcalStayPeriodKey = (giteId: string, checkIn: string, checkOut: string) =>
  `${giteId}|${checkIn}|${checkOut}`;

export async function recordDeletedExportedDirectStays(
  tx: TenantTransactionClient,
  reservations: Pick<Reservation,
    "gite_id" | "date_entree" | "date_sortie" | "booking_source" | "source_paiement" |
    "export_to_ical" | "origin_system" | "prix_total" | "prix_par_nuit" | "commentaire"
  >[],
) {
  const organizationId = getOrganizationId();
  const rows = reservations.flatMap((reservation) => {
    if (!reservation.gite_id || getBookingSource(reservation) !== "Direct" ||
      !shouldExportReservationToIcal(reservation)) return [];

    return [{
      organization_id: organizationId,
      action: DELETED_STAY_ACTION,
      resource_type: "gite",
      resource_id: reservation.gite_id,
      metadata_json: encodeJsonField({
        checkIn: reservation.date_entree.toISOString().slice(0, 10),
        checkOut: reservation.date_sortie.toISOString().slice(0, 10),
      }),
    }];
  });
  if (rows.length) await tx.auditLog.createMany({ data: rows });
}

export async function loadRecentlyDeletedIcalPeriods(giteIds: string[]) {
  const periods = new Set<string>();
  if (!giteIds.length) return periods;

  const entries = await prisma.auditLog.findMany({
    where: {
      action: DELETED_STAY_ACTION,
      resource_type: "gite",
      resource_id: { in: giteIds },
      createdAt: { gte: new Date(Date.now() - AIRBNB_CACHE_WINDOW_MS) },
    },
    select: { resource_id: true, metadata_json: true },
  });
  for (const entry of entries) {
    const dates = fromJsonString<{ checkIn: string; checkOut: string } | null>(entry.metadata_json, null);
    if (entry.resource_id && dates) {
      periods.add(getIcalStayPeriodKey(entry.resource_id, dates.checkIn, dates.checkOut));
    }
  }
  return periods;
}
