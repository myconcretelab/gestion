import type { BookingRequest } from "@prisma/client";
import prisma, { type TenantTransactionClient } from "../../db/prisma.js";
import {
  BookedValidationError,
  encodeBookingRequestPricingSnapshot,
  hydrateBookingRequest,
  type BookingQuote,
} from "../../services/booked.js";
import {
  assertTouristTaxReady,
  computeTotals,
  type OptionsInput,
} from "../../services/contractCalculator.js";
import { encodeJsonField, fromJsonString } from "../../utils/jsonFields.js";
import { toNumber } from "../../utils/money.js";
import { assertTransactionAvailability, lockBookingGite } from "./locking.js";
import { bookingReservationData } from "./reservation.js";

export const optionConflict = (message: string) =>
  new BookedValidationError({
    message,
    code: "contract_option_conflict",
    statusCode: 409,
  });

type OptionContractTerms = {
  giteId: string;
  dateDebut: Date;
  dateFin: Date;
  deadline: Date;
};

export const assertOptionContractTerms = (
  request: BookingRequest,
  terms: OptionContractTerms,
) => {
  if (
    !request.contract_required ||
    request.gite_id !== terms.giteId ||
    +request.date_entree !== +terms.dateDebut ||
    +request.date_sortie !== +terms.dateFin
  ) {
    throw optionConflict(
      "Le gîte et les dates du contrat doivent correspondre à la demande en option.",
    );
  }
  if (
    Number.isNaN(+terms.deadline) ||
    request.hold_expires_at.toISOString().slice(0, 10) !==
    terms.deadline.toISOString().slice(0, 10)
  ) {
    throw optionConflict(
      "La date limite du contrat doit correspondre à l’échéance de l’option.",
    );
  }
};

export const assertActiveContractOption = (request: BookingRequest) => {
  if (request.status !== "option" || request.hold_expires_at <= new Date()) {
    throw optionConflict("Cette option a expiré ou a déjà été traitée.");
  }
};

export const loadContractOption = async (id: string) => {
  const request = await prisma.bookingRequest.findUnique({ where: { id } });
  if (!request)
    throw optionConflict("La demande liée à ce contrat est introuvable.");
  return request;
};

export const CONTRACT_CONFIRMATION_EMAIL_JOB =
  "booking.contract_confirmation.email";
export const CONTRACT_CONFIRMATION_SMS_JOB =
  "booking.contract_confirmation.sms";
export const CONTRACT_CONFIRMATION_OWNER_JOB =
  "booking.contract_confirmation.owner";

export async function getContractConfirmationEmailStatus(contractId: string) {
  const contract = await prisma.contrat.findUnique({
    where: { id: contractId },
    select: { booking_request_id: true, reservation_id: true },
  });
  if (!contract) return null;
  if (!contract.booking_request_id || !contract.reservation_id) {
    throw optionConflict("La réservation n’a pas encore été confirmée.");
  }
  const job = await prisma.organizationJob.findFirst({
    where: {
      type: CONTRACT_CONFIRMATION_EMAIL_JOB,
      idempotency_key: `${CONTRACT_CONFIRMATION_EMAIL_JOB}:${contract.booking_request_id}`,
    },
    select: { status: true },
  });
  if (!job) return "not_applicable";
  if (job.status === "completed") return "sent";
  if (job.status === "failed") return "failed";
  return "pending";
}

export const confirmContractOption = async (
  tx: TenantTransactionClient,
  input: {
    requestId: string;
    contractId: string;
    giteId: string;
    acceptExpired: boolean;
  },
) => {
  await lockBookingGite(tx, input.giteId);
  const request = await tx.bookingRequest.findUniqueOrThrow({
    where: { id: input.requestId },
    include: { contract: { include: { gite: true } } },
  });
  const contract = request.contract;
  if (!contract || contract.id !== input.contractId) {
    throw optionConflict(
      "Le contrat lié à l’option a changé. Rechargez le dossier.",
    );
  }
  if (
    request.status === "approved" &&
    contract.reservation_id === request.approved_reservation_id &&
    contract.reservation_id
  ) {
    return contract;
  }
  const now = new Date();
  if (
    !["option", "option_expired"].includes(request.status) ||
    contract.reservation_id
  ) {
    throw optionConflict("Cette option ne peut plus être confirmée.");
  }
  if (request.hold_expires_at <= now && !input.acceptExpired) {
    throw optionConflict(
      "L’option a expiré. Relisez le dossier puis lancez la vérification des disponibilités.",
    );
  }
  if (
    contract.statut_reception_contrat !== "recu" &&
    !contract.signed_document_path
  ) {
    throw optionConflict(
      "Enregistrez le retour du contrat signé avant de confirmer la réservation.",
    );
  }
  assertOptionContractTerms(request, {
    giteId: contract.gite_id,
    dateDebut: contract.date_debut,
    dateFin: contract.date_fin,
    deadline: contract.arrhes_date_limite,
  });
  await assertTransactionAvailability(tx, request);

  const options = fromJsonString<OptionsInput>(contract.options, {});
  const prixParNuit = toNumber(contract.prix_par_nuit);
  const remiseMontant = toNumber(contract.remise_montant);
  const arrhesMontant = toNumber(contract.arrhes_montant);
  const totals = computeTotals({
    dateDebut: contract.date_debut,
    dateFin: contract.date_fin,
    prixParNuit,
    remiseMontant,
    nbAdultes: contract.nb_adultes,
    nbEnfants: contract.nb_enfants_2_17,
    arrhesMontant,
    options,
    gite: contract.gite,
  });
  assertTouristTaxReady(totals);
  const quote: BookingQuote = hydrateBookingRequest(request).pricing_snapshot;
  const { departTardif, ...optionsDetail } = totals.optionsDetail;
  const pricing = encodeBookingRequestPricingSnapshot({
    ...quote,
    montant_hebergement: totals.montantBase,
    total_options: totals.optionsTotal,
    options_detail: { ...optionsDetail, depart_tardif: departTardif },
    taxe_sejour: totals.taxeSejourCalculee,
    tourist_tax: options.tourist_tax,
    tourist_tax_result: totals.touristTaxes?.[0],
    total_global: totals.totalGlobal,
    arrhes_theoriques: arrhesMontant,
  });
  const updatedRequest = {
    hote_nom: contract.locataire_nom,
    email: contract.locataire_email ?? request.email,
    telephone: contract.locataire_tel || request.telephone,
    nb_adultes: contract.nb_adultes,
    nb_enfants_2_17: contract.nb_enfants_2_17,
    options: encodeJsonField(options),
    pricing_snapshot: pricing,
  };
  const reservation = await tx.reservation.create({
    data: {
      ...bookingReservationData({ ...request, ...updatedRequest }),
      adresse: contract.locataire_adresse || null,
      prix_par_nuit: contract.prix_par_nuit,
      remise_montant: contract.remise_montant,
    },
  });
  await tx.bookingRequest.update({
    where: {
      id: request.id,
      status: request.status,
      updatedAt: request.updatedAt,
    },
    data: {
      ...updatedRequest,
      status: "approved",
      approved_reservation_id: reservation.id,
      decided_at: now,
    },
  });
  const updatedContract = await tx.contrat.update({
    where: {
      id: contract.id,
      reservation_id: null,
      date_derniere_modif: contract.date_derniere_modif,
    },
    data: {
      reservation_id: reservation.id,
      statut_reception_contrat: "recu",
      date_reception_contrat:
        contract.date_reception_contrat ??
        contract.signed_document_uploaded_at ??
        now,
    },
    include: { gite: true },
  });

  await queueBookingConfirmation(tx, request, updatedRequest);
  return updatedContract;
};

export const queueBookingConfirmation = async (
  tx: TenantTransactionClient,
  request: Pick<BookingRequest, "id" | "organization_id">,
  contact: Pick<BookingRequest, "email" | "telephone">,
) => {
  const notificationTypes = [CONTRACT_CONFIRMATION_OWNER_JOB];
  if (contact.email) notificationTypes.push(CONTRACT_CONFIRMATION_EMAIL_JOB);
  if (contact.telephone) notificationTypes.push(CONTRACT_CONFIRMATION_SMS_JOB);
  for (const type of notificationTypes) {
    await tx.organizationJob.create({
      data: {
        organization_id: request.organization_id,
        type,
        idempotency_key: type + ":" + request.id,
        payload_json: JSON.stringify({ requestId: request.id }),
      },
    });
  }
};
