import { randomBytes } from "node:crypto";
import type { BookingRequest, BookingPayment } from "@prisma/client";
import { env } from "../../config/env.js";
import prisma, { type TenantTransactionClient } from "../../db/prisma.js";
import { BookedValidationError } from "../../services/booked.js";
import { queueBookingConfirmation } from "./contractOption.js";
import { assertTransactionAvailability, lockBookingGite } from "./locking.js";
import { bookingReservationData } from "./reservation.js";

export const BOOKING_TERMS_VERSION = "2026-11-28";
export const BOOKING_ARRHES_REFUND_DAYS = 60;

export const bookingTermsUrl = (version = BOOKING_TERMS_VERSION) =>
  new URL(`/conditions-de-location/${version}.html`, env.APP_PUBLIC_URL).href;

export const guestBookingUrl = (code: string) =>
  new URL(`/api/sejours/${code}`, env.APP_PUBLIC_URL).href;

export const newGuestBookingCode = () => randomBytes(32).toString("base64url");

export const guestBookingConflict = (message: string) =>
  new BookedValidationError({ code: "guest_booking_conflict", statusCode: 409, message });

export const loadGuestBookingValidation = (id: string) =>
  prisma.bookingRequest.findUnique({
    where: { id },
    select: { guest_terms_version: true, payment: { select: { id: true, status: true } } },
  });

export const loadGuestContractDefaults = (giteId: string) =>
  prisma.gite.findUniqueOrThrow({
    where: { id: giteId },
    select: {
      heure_arrivee_defaut: true,
      heure_depart_defaut: true,
      caution_montant_defaut: true,
      cheque_menage_montant_defaut: true,
    },
  });

const settledCardDeposit = (payment: BookingPayment | null) =>
  payment?.status === "paid" ? Math.max(0, payment.paid_amount_cents - payment.refunded_amount_cents) : 0;

export const guestDepositReceived = (request: BookingRequest & { payment: BookingPayment | null }) =>
  Boolean(request.offline_deposit_at) ||
  (request.required_deposit_cents > 0 && settledCardDeposit(request.payment) >= request.required_deposit_cents);

export const confirmGuestTermsBooking = async (
  tx: TenantTransactionClient,
  request: BookingRequest & { payment: BookingPayment | null },
) => {
  if (
    !request.guest_terms_version ||
    !request.guest_terms_accepted_at ||
    request.contract_required ||
    request.status !== "pending" ||
    request.hold_expires_at <= new Date() ||
    (request.required_deposit_cents > 0 && !guestDepositReceived(request))
  ) return request;

  await assertTransactionAvailability(tx, request);
  const reservation = await tx.reservation.create({ data: bookingReservationData(request) });
  const result = await tx.bookingRequest.update({
    where: { id: request.id },
    data: {
      status: "approved",
      approved_reservation_id: reservation.id,
      decided_at: new Date(),
      decision_note: request.required_deposit_cents > 0
        ? "Confirmation après acceptation des conditions et réception des arrhes."
        : "Confirmation après acceptation des conditions de réservation.",
    },
  });
  if (request.offline_deposit_at) {
    await tx.reservationRecordedPayment.create({
      data: {
        reservation_id: reservation.id,
        amount_cents: request.required_deposit_cents,
        paid_on: request.offline_deposit_at,
        method: request.offline_deposit_method,
        purpose: "deposit",
      },
    });
  }
  await queueBookingConfirmation(tx, request, request);
  return result;
};

export const acceptGuestBooking = (request: BookingRequest, version: string) =>
  prisma.$transaction(async (tx) => {
    await lockBookingGite(tx, request.gite_id);
    const current = await tx.bookingRequest.findUniqueOrThrow({
      where: { id: request.id },
      include: { payment: true },
    });
    if (current.guest_code !== request.guest_code) {
      throw guestBookingConflict("Ce lien a été remplacé. Utilisez le dernier lien reçu.");
    }
    if (current.status === "approved" && current.guest_terms_accepted_at) return current;
    if (current.status !== "pending" || current.hold_expires_at <= new Date()) {
      throw guestBookingConflict("L’option a expiré. Contactez le propriétaire pour vérifier les disponibilités.");
    }
    if (!current.guest_terms_version || current.guest_terms_version !== version) {
      throw guestBookingConflict("Les conditions ont changé. Relisez le récapitulatif du séjour.");
    }
    const updated = await tx.bookingRequest.update({
      where: { id: current.id },
      data: { guest_terms_accepted_at: current.guest_terms_accepted_at ?? new Date() },
      include: { payment: true },
    });
    return confirmGuestTermsBooking(tx, updated);
  });

export const recordGuestOfflineDeposit = (request: BookingRequest, method: "check" | "transfer") =>
  prisma.$transaction(async (tx) => {
    await lockBookingGite(tx, request.gite_id);
    const current = await tx.bookingRequest.findUniqueOrThrow({
      where: { id: request.id },
      include: { payment: true },
    });
    if (current.offline_deposit_at) return current;
    if (
      !current.guest_terms_version ||
      !current.required_deposit_cents ||
      current.status !== "pending" ||
      current.hold_expires_at <= new Date()
    ) {
      throw guestBookingConflict("Cette option ne peut plus recevoir d’arrhes. Vérifiez le dossier.");
    }
    if (current.payment && current.payment.status !== "expired") {
      throw guestBookingConflict("Un paiement par carte est en cours ou enregistré pour ces arrhes.");
    }
    const updated = await tx.bookingRequest.update({
      where: { id: current.id },
      data: { offline_deposit_at: new Date(), offline_deposit_method: method === "check" ? "Chèque" : "Virement" },
      include: { payment: true },
    });
    return confirmGuestTermsBooking(tx, updated);
  });
