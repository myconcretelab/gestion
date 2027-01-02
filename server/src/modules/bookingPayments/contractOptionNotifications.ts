import { randomUUID } from "node:crypto";
import prisma from "../../db/prisma.js";
import { env } from "../../config/env.js";
import { hydrateBookingRequest } from "../../services/booked.js";
import {
  buildBookingRequestApprovedSms,
  sendBookingRequestApprovedEmail,
} from "../../services/bookingRequestEmail.js";
import { notifyBookingRequestApproved } from "../../services/ownerNotificationEvents.js";
import {
  getSmsConfigurationStatus,
  sendOvhSms,
} from "../../services/ovhSms.js";
import {
  runOrganizationJobBatch,
  type OrganizationJobHandler,
} from "../system/jobs.js";
import {
  CONTRACT_CONFIRMATION_EMAIL_JOB,
  CONTRACT_CONFIRMATION_OWNER_JOB,
  CONTRACT_CONFIRMATION_SMS_JOB,
} from "./contractOption.js";

const loadRequest = async (job: Parameters<OrganizationJobHandler>[0]) => {
  const { requestId } =
    typeof job.payload_json === "string"
      ? JSON.parse(job.payload_json)
      : job.payload_json;
  return prisma.bookingRequest.findFirst({
    where: {
      id: requestId,
      status: "approved",
      approved_reservation_id: { not: null },
    },
    include: { gite: true, contract: true, payment: true },
  });
};

const email: OrganizationJobHandler = async (job) => {
  const request = await loadRequest(job);
  if (request?.email) {
    const payload = hydrateBookingRequest(request);
    await sendBookingRequestApprovedEmail({
      ...payload,
      guest_contract_arrhes_due: request.guest_code && request.contract?.statut_paiement_arrhes !== "recu"
        ? Number(request.contract?.arrhes_montant ?? 0)
        : undefined,
    });
  }
};

const sms: OrganizationJobHandler = async (job) => {
  const request = await loadRequest(job);
  if (!request?.telephone || !getSmsConfigurationStatus().configured) return;
  await sendOvhSms({
    recipient: request.telephone,
    message: buildBookingRequestApprovedSms(hydrateBookingRequest(request)),
  });
};

const owner: OrganizationJobHandler = async (job) => {
  const request = await loadRequest(job);
  if (
    request &&
    !(await notifyBookingRequestApproved(hydrateBookingRequest(request)))
  ) {
    throw new Error("Notification de confirmation propriétaire non remise.");
  }
};

const workerId = "booking-contract-" + randomUUID();
export const runContractConfirmationJobBatch = () =>
  runOrganizationJobBatch({
    workerId,
    leaseMs: env.ORGANIZATION_JOB_LEASE_MS,
    maxAttempts: env.ORGANIZATION_JOB_MAX_ATTEMPTS,
    handlers: {
      [CONTRACT_CONFIRMATION_EMAIL_JOB]: email,
      [CONTRACT_CONFIRMATION_SMS_JOB]: sms,
      [CONTRACT_CONFIRMATION_OWNER_JOB]: owner,
    },
  });
