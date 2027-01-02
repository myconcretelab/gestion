import type { TenantTransactionClient } from "../../db/prisma.js";
import { BOOKING_BLOCKING_STATUSES, BookedValidationError } from "../../services/booked.js";

import {
  blockingGiteWhere,
  loadBookingGiteIds,
  lockGiteRows,
} from "../../services/giteAvailabilityLinks.js";

// Lock all directly linked gîtes in the same order, including when a link is edited.
export const lockBookingGite = async (tx: TenantTransactionClient, giteId: string) => {
  // Acquiring SQLite's write lock before reading avoids upgrading a stale read transaction.
  if (!process.env.DATABASE_URL?.startsWith("postgres")) {
    return tx.gite.update({
      where: { id: giteId },
      data: { updatedAt: new Date() },
      select: { booking_contract_required: true, booking_terms_enabled: true, booking_deposit_required: true },
    });
  }

  const linkedIds = await loadBookingGiteIds(tx, giteId);
  await lockGiteRows(tx, [giteId, ...linkedIds]);
  const [gite, currentIds] = await Promise.all([
    tx.gite.findUniqueOrThrow({ where: { id: giteId }, select: { booking_contract_required: true, booking_terms_enabled: true, booking_deposit_required: true } }),
    loadBookingGiteIds(tx, giteId),
  ]);
  if (currentIds.some((id) => !linkedIds.includes(id))) {
    throw new BookedValidationError({
      statusCode: 409,
      code: "availability_links_changed",
      message: "Les hébergements liés ont changé. Réessayez de réserver.",
    });
  }
  return gite;
};

export const assertTransactionAvailability = async (
  tx: TenantTransactionClient,
  request: {
    gite_id: string;
    date_entree: Date;
    date_sortie: Date;
    id?: string;
  },
) => {
  const dates = {
    ...blockingGiteWhere(request.gite_id),
    date_entree: { lt: request.date_sortie },
    date_sortie: { gt: request.date_entree },
  };
  const reservation = await tx.reservation.findFirst({
    where: dates,
    select: { id: true },
  });
  const otherRequest = await tx.bookingRequest.findFirst({
    where: {
      ...dates,
      status: { in: BOOKING_BLOCKING_STATUSES },
      hold_expires_at: { gt: new Date() },
      ...(request.id ? { NOT: { id: request.id } } : {}),
    },
    select: { id: true },
  });
  if (reservation || otherRequest)
    throw new BookedValidationError({
      statusCode: 409,
      code: "booking_conflict",
      message:
        "Ces dates ne sont plus disponibles. Choisissez un autre séjour.",
    });
};

export const assertNoContractOption = async (
  tx: TenantTransactionClient,
  giteId: string,
  dateEntree: Date,
  dateSortie: Date,
) => {
  const option = await tx.bookingRequest.findFirst({
    where: {
      ...blockingGiteWhere(giteId),
      OR: [{ status: "option" }, { status: "pending", guest_code: { not: null } }],
      hold_expires_at: { gt: new Date() },
      date_entree: { lt: dateSortie },
      date_sortie: { gt: dateEntree },
    },
    select: { id: true },
  });
  if (option) {
    throw new BookedValidationError({
      code: "contract_option_conflict",
      statusCode: 409,
      message: "Ces dates sont en option pour une autre demande sur cet hébergement ou un hébergement lié.",
      details: { booking_request_id: option.id },
    });
  }
};
