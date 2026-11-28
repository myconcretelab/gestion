import type { TenantTransactionClient } from "../../db/prisma.js";
import { BOOKING_BLOCKING_STATUSES, BookedValidationError } from "../../services/booked.js";

// A real database write takes the gîte row lock before checking and allocating dates.
// PostgreSQL serializes competing allocations; SQLite serializes writers.
export const lockBookingGite = (
  tx: TenantTransactionClient,
  giteId: string,
) =>
  tx.gite.update({
    where: { id: giteId },
    data: { updatedAt: new Date() },
    select: { booking_contract_required: true },
  });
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
    gite_id: request.gite_id,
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
      gite_id: giteId,
      status: "option",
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
      message: "Ces dates sont en option pour une autre demande.",
      details: { booking_request_id: option.id },
    });
  }
};
