import type { BookingRequest } from "@prisma/client";
import { bookingTermsUrl, confirmGuestTermsBooking, guestBookingConflict, guestBookingUrl } from "./guestBooking.js";
import { runContractConfirmationJobBatch } from "./contractOptionNotifications.js";
import { sendBookingPaymentEmails } from "../../services/bookingRequestEmail.js";
import { env } from "../../config/env.js";
import { buildBookingConfirmation } from "./confirmation.js";
import {
  queueBookingPaymentTelegram,
  runBookingTelegramJobBatch,
} from "./telegram.js";
import { queueBookingPaymentSms, runBookingSmsJobBatch } from "./sms.js";
import {
  applyReservationLinkSession,
  sendReservationLinkReceipt,
} from "./reservationLinks.js";
import crypto from "node:crypto";
import type Stripe from "stripe";
import prisma, { systemPrisma } from "../../db/prisma.js";
import {
  getOrganizationId,
  runWithOrganization,
} from "../organizations/context.js";
import {
  bookingStripeConfig,
  bookingStripePlatformConfig,
  getBookingStripe,
} from "./provider.js";
import { assertTransactionAvailability, lockBookingGite } from "./locking.js";
import { bookingReservationData } from "./reservation.js";
import { getReservationPaymentTracking } from "../reservationPayments/ledger.js";
import { checkoutStayLines, confirmedStripeTax } from "./touristTax.js";
import {
  BookedValidationError,
  hydrateBookingRequest,
  type BookingQuote,
} from "../../services/booked.js";

export { cents } from "./money.js";
import { cents } from "./money.js";
export const paymentAmounts = (
  quote: BookingQuote,
  purpose: "deposit" | "full",
) => {
  const total = cents(quote.total_global);
  const amount = purpose === "deposit" ? cents(quote.arrhes_theoriques) : total;
  if (amount < 50 || amount > total)
    throw Object.assign(
      new Error(
        "Ce montant ne permet pas un paiement par carte. Choisissez le paiement sur place.",
      ),
      { statusCode: 400, code: "invalid_payment_amount" },
    );
  return { amount, total };
};
const tokenHash = (token: string) =>
  crypto.createHash("sha256").update(token).digest("hex");
export const prepareBookingPayment = (
  quote: BookingQuote,
  purpose: "deposit" | "full",
  accountId?: string | null,
  guestCode?: string,
) => {
  const { amount, total } = paymentAmounts(quote, purpose);
  const token = guestCode ?? crypto.randomBytes(32).toString("base64url");
  const expires = Math.floor(Date.now() / 1000) + 31 * 60;
  const tax =
    purpose === "full" ? cents(quote.tourist_tax_result?.host_amount ?? 0) : 0;
  return {
    token,
    data: {
      organization_id: getOrganizationId(),
      stripe_mode: bookingStripePlatformConfig()?.mode ?? "test",
      stripe_account_id: accountId ?? null,
      terms_required: !guestCode,
      purpose,
      amount_cents: amount,
      total_cents: total,
      quoted_tourist_tax_cents: tax > 0 && tax <= amount ? tax : 0,
      access_token_hash: tokenHash(token),
      expires_at: new Date(expires * 1000),
    },
  };
};
export const createBookingCheckout = async (
  requestId: string,
  token: string,
) => {
  const { stripe, config, connected, requestOptions } =
    await getBookingStripe();
  const request = await prisma.bookingRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: { gite: true, payment: true },
  });
  const payment = request.payment;
  if (
    !payment ||
    payment.stripe_mode !== config.mode ||
    payment.stripe_account_id !== (connected ? config.accountId : null) ||
    payment.access_token_hash !== tokenHash(token)
  )
    throw new Error("Paiement introuvable.");
  const quote = hydrateBookingRequest(request).pricing_snapshot as BookingQuote;
  const purpose = payment.purpose;
  const amount = payment.amount_cents;
  const expires = Math.floor(payment.expires_at.getTime() / 1000);
  const termsUrl = payment.terms_required ? bookingTermsUrl() : null;
  const resultUrl = (result: string) => request.guest_code
    ? guestBookingUrl(request.guest_code)
    : `${config.returnUrl}#booked_payment=${encodeURIComponent(payment.id)}&token=${token}&result=${result}`;
  // Persist the intent first. A timed-out create call can still have created Checkout;
  // the same idempotency key is then used by reconciliation, never another charge.
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      ...(termsUrl
        ? {
            consent_collection: { terms_of_service: "required" },
            custom_text: {
              terms_of_service_acceptance: {
                message: `J’accepte les [conditions générales de location](${termsUrl}).`,
              },
            },
          }
        : {}),
      allowed_payment_method_types: ["card"],
      locale: "fr",
      customer_email: request.email || undefined,
      client_reference_id: payment.id,
      metadata: {
        booking_payment_id: payment.id,
        organization_id: getOrganizationId(),
        ...(termsUrl ? { booking_terms_url: termsUrl } : {}),
      },
      payment_intent_data: { metadata: { booking_payment_id: payment.id } },
      line_items: checkoutStayLines(
        amount,
        payment.quoted_tourist_tax_cents ?? 0,
        `${purpose === "deposit" ? "Arrhes" : "Séjour complet"} — ${request.gite.nom}`,
        `${request.date_entree.toISOString().slice(0, 10)} au ${request.date_sortie.toISOString().slice(0, 10)} · ${quote.nb_nuits} nuits · options incluses dans le total du séjour`,
      ),
      expires_at: expires,
      success_url: resultUrl("success"),
      cancel_url: resultUrl("cancel"),
    },
    { ...requestOptions, idempotencyKey: `booking-checkout-${payment.id}` },
  );
  await prisma.bookingPayment.update({
    where: { id: payment.id },
    data: { stripe_session_id: session.id },
  });
  if (!session.url || !session.url.startsWith("https://checkout.stripe.com/"))
    throw new Error("URL Stripe invalide.");
  return {
    checkout_url: session.url,
    payment_id: payment.id,
    expires_at: payment.expires_at,
  };
};

export const startGuestDepositCheckout = async (input: BookingRequest) => {
  const { config, connected } = await getBookingStripe();
  const code = input.guest_code;
  if (!code) throw guestBookingConflict("Lien de séjour indisponible.");
  await prisma.$transaction(async (tx) => {
    await lockBookingGite(tx, input.gite_id);
    const request = await tx.bookingRequest.findUniqueOrThrow({
      where: { id: input.id },
      include: { contract: true, payment: true },
    });
    const contract = request.contract;
    const active = ["pending", "option"].includes(request.status) && request.hold_expires_at > new Date(Date.now() + 32 * 60_000);
    const confirmed = request.status === "approved" && !!request.approved_reservation_id;
    if (
      request.guest_code !== code || (!active && !confirmed) ||
      request.offline_deposit_at ||
      (request.contract_required && (!contract?.pdf_sent_path || contract.statut_paiement_arrhes === "recu"))
    ) throw guestBookingConflict("Les arrhes ne peuvent pas être réglées en ligne pour ce séjour.");

    if (request.payment) {
      if (request.payment.status === "pending" && request.payment.expires_at > new Date()) return;
      if (request.payment.status !== "expired" || request.payment.paid_at) {
        throw guestBookingConflict("Vérifiez le règlement en cours avant de réessayer.");
      }
      await tx.bookingPayment.delete({ where: { id: request.payment.id } });
    }
    const quote = hydrateBookingRequest(request).pricing_snapshot as BookingQuote;
    const data = prepareBookingPayment({
      ...quote,
      arrhes_theoriques: contract ? Number(contract.arrhes_montant) : request.required_deposit_cents / 100,
      total_global: contract ? Number(contract.arrhes_montant) + Number(contract.solde_montant) : quote.total_global,
    }, "deposit", connected ? config.accountId : null, code).data;
    await tx.bookingPayment.create({ data: { ...data, booking_request_id: request.id } });
  });
  return createBookingCheckout(input.id, code);
};

export const applyVerifiedSession = async (
  session: Stripe.Checkout.Session,
  accountId: string | null = null,
) => {
  // Called only with an SDK-verified webhook or an authenticated Stripe API response.
  const config = bookingStripePlatformConfig();
  if (
    !config ||
    session.livemode !== config.livemode ||
    session.mode !== "payment"
  )
    return "ignored";
  const paymentId = session.metadata?.booking_payment_id;
  if (!paymentId || session.metadata?.organization_id !== getOrganizationId())
    return "ignored";
  const payment = await prisma.bookingPayment.findUnique({
    where: { id: paymentId },
    include: { booking_request: true },
  });
  if (
    !payment ||
    payment.stripe_mode !== config.mode ||
    payment.stripe_account_id !== accountId ||
    (payment.stripe_session_id && payment.stripe_session_id !== session.id) ||
    session.client_reference_id !== payment.id
  )
    return "ignored";
  if (payment.reservation_id)
    return applyReservationLinkSession(session, payment.id, accountId);
  if (!payment.booking_request) return "ignored";
  if (session.payment_status !== "paid") {
    if (session.status === "expired") {
      await prisma.$transaction(async (tx) => {
        const changed = await tx.bookingPayment.updateMany({
          where: { id: payment.id, status: "pending" },
          data: { status: "expired", stripe_session_id: session.id },
        });
        if (changed.count && !payment.booking_request!.guest_code)
          await tx.bookingRequest.updateMany({
            where: { id: payment.booking_request_id!, status: "pending" },
            data: { status: "expired", decided_at: new Date() },
          });
      });
    }
    return "unpaid";
  }
  const intent =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;
  if (!intent) return "ignored";
  return prisma.$transaction(async (tx) => {
    await lockBookingGite(tx, payment.booking_request!.gite_id);
    const current = await tx.bookingPayment.findUniqueOrThrow({
      where: { id: payment.id },
      include: { booking_request: true },
    });
    if (current.paid_at) return "duplicate";
    if (current.stripe_session_id && current.stripe_session_id !== session.id) return "ignored";
    const request = current.booking_request;
    if (!request) return "ignored";
    let review =
      session.currency !== current.currency ||
      session.amount_total !== current.amount_cents
        ? `Montant ou devise Stripe différent du devis : ${session.amount_total} centimes ${session.currency || "inconnue"}.`
        : null;
    const guest = Boolean(request.guest_code);
    const confirmedGuest = guest && request.status === "approved" && Boolean(request.approved_reservation_id);
    const activeGuest = guest && ["pending", "option"].includes(request.status) && request.hold_expires_at > new Date();
    if (guest ? !confirmedGuest && !activeGuest : !["pending", "expired"].includes(request.status) || request.approved_reservation_id)
      review = "La demande a déjà été traitée ou l’option a expiré.";
    if (guest && request.offline_deposit_at)
      review = "Un règlement par chèque ou virement figure déjà dans le dossier.";
    if (guest && request.contract_required) {
      const contract = await tx.contrat.findUnique({
        where: { booking_request_id: request.id },
        select: { statut_paiement_arrhes: true },
      });
      if (!contract || contract.statut_paiement_arrhes === "recu") {
        review = "Le contrat ou son suivi de règlement a changé pendant le paiement.";
      }
    }
    const acceptedTerms = session.consent?.terms_of_service === "accepted";
    if (current.terms_required && !acceptedTerms)
      review ??=
        "L’acceptation des conditions générales est absente de la session Stripe. Vérifiez le dossier avant de confirmer.";
    if (current.refunded_amount_cents > 0)
      review =
        "Ce paiement a déjà fait l’objet d’un remboursement ; ne pas confirmer automatiquement.";
    if (!review && !confirmedGuest) {
      try {
        await assertTransactionAvailability(tx, request);
      } catch (error) {
        if (!(error instanceof BookedValidationError)) throw error;
        review =
          "Paiement reçu après réattribution des dates : vérification et remboursement éventuel nécessaires.";
      }
    }
    const recordedAt = new Date();
    const updatedPayment = await tx.bookingPayment.update({
      where: { id: current.id },
      data: {
        stripe_session_id: session.id,
        stripe_payment_intent: intent,
        paid_amount_cents: session.amount_total || 0,
        paid_at: recordedAt,
        terms_accepted_at: acceptedTerms ? recordedAt : null,
        status: review ? "requires_review" : "paid",
        review_reason: review,
      },
    });
    if (review) return "requires_review";
    if (guest) {
      if (request.contract_required) {
        await tx.contrat.updateMany({
          where: { booking_request_id: request.id },
          data: { statut_paiement_arrhes: "recu", date_paiement_arrhes: recordedAt, mode_paiement_arrhes: "Stripe" },
        });
        return "paid";
      }
      const updatedRequest = await confirmGuestTermsBooking(tx, { ...request, payment: updatedPayment });
      return updatedRequest.status === "approved" ? "confirmed" : "paid";
    }
    const reservation = await tx.reservation.create({
      data: bookingReservationData(request),
    });
    await tx.bookingRequest.update({
      where: { id: request.id },
      data: {
        status: "approved",
        approved_reservation_id: reservation.id,
        decided_at: new Date(),
        decision_note: `Confirmation automatique après paiement Stripe (${current.purpose === "deposit" ? "arrhes" : "totalité"}).`,
      },
    });
    if (current.quoted_tourist_tax_cents) {
      const tracking = await getReservationPaymentTracking(reservation.id, tx);
      const tax =
        tracking.tourist_tax?.expectedCents === current.quoted_tourist_tax_cents
          ? confirmedStripeTax(tracking, current.quoted_tourist_tax_cents)
          : null;
      if (tax)
        await tx.bookingPayment.update({
          where: { id: current.id },
          data: { tourist_tax_details: JSON.stringify(tax) },
        });
    }
    return "confirmed";
  });
};

export const deliverPaymentNotification = async (id: string) => {
  const lease = await prisma.bookingPayment.updateMany({
    where: {
      id,
      stripe_mode: bookingStripePlatformConfig()?.mode ?? "disabled",
      status: {
        in: ["paid", "requires_review", "refunded", "partially_refunded"],
      },
      notification_sent_at: null,
      OR: [
        { notification_lease_at: null },
        { notification_lease_at: { lt: new Date(Date.now() - 5 * 60_000) } },
      ],
    },
    data: { notification_lease_at: new Date() },
  });
  if (!lease.count) return;
  try {
    const payment = await prisma.bookingPayment.findUniqueOrThrow({
      where: { id },
      include: {
        booking_request: { include: { gite: true } },
        reservation: { include: { gite: true } },
        payment_link: true,
      },
    });
    await queueBookingPaymentTelegram(payment);
    if (payment.reservation_id && payment.reservation) {
      await sendReservationLinkReceipt(payment);
      await prisma.bookingPayment.update({
        where: { id },
        data: { notification_sent_at: new Date(), notification_lease_at: null },
      });
      return;
    }
    if (!payment.booking_request)
      throw new Error("Demande de paiement introuvable.");
    const request = hydrateBookingRequest(payment.booking_request);
    const guestUrl = payment.booking_request.guest_code ? guestBookingUrl(payment.booking_request.guest_code) : undefined;
    await sendBookingPaymentEmails({ ...request, guest_url: guestUrl }, payment, Boolean(guestUrl));
    if (!guestUrl) await queueBookingPaymentSms(payment);
    await prisma.bookingPayment.update({
      where: { id },
      data: { notification_sent_at: new Date(), notification_lease_at: null },
    });
  } catch (error) {
    await prisma.bookingPayment.updateMany({
      where: { id },
      data: { notification_lease_at: null },
    });
    throw error;
  }
};

export const refreshPayment = async (id: string) => {
  let payment = await prisma.bookingPayment.findUniqueOrThrow({
    where: { id },
  });
  if (payment.stripe_mode !== bookingStripePlatformConfig()?.mode) return;
  if (
    ["pending", "creating"].includes(payment.status) &&
    !payment.stripe_session_id
  ) {
    const { stripe, requestOptions } = await getBookingStripe();
    let found = false;
    for await (const session of stripe.checkout.sessions.list(
      {
        created: { gte: Math.floor(payment.createdAt.getTime() / 1000) - 5 },
        limit: 100,
      },
      requestOptions,
    )) {
      if (
        session.client_reference_id === payment.id &&
        session.metadata?.booking_payment_id === payment.id
      ) {
        await prisma.bookingPayment.updateMany({
          where: {
            id,
            paid_at: null,
            status: { in: ["pending", "creating"] },
            stripe_session_id: null,
          },
          data: {
            stripe_session_id: session.id,
            ...(payment.status === "creating" ? { status: "pending" } : {}),
          },
        });
        await applyVerifiedSession(
          session,
          requestOptions.stripeAccount ?? null,
        );
        found = true;
        break;
      }
    }
    if (!found && payment.expires_at.getTime() + 180_000 < Date.now()) {
      await prisma.$transaction(async (tx) => {
        await tx.bookingPayment.updateMany({
          where: {
            id,
            status: { in: ["pending", "creating"] },
            stripe_session_id: null,
          },
          data: { status: "expired" },
        });
        if (payment.booking_request_id)
          await tx.bookingRequest.updateMany({
            where: { id: payment.booking_request_id!, status: "pending", guest_code: null },
            data: { status: "expired" },
          });
      });
    }
    payment = await prisma.bookingPayment.findUniqueOrThrow({ where: { id } });
  }
  if (payment.status === "pending" && payment.stripe_session_id) {
    const { stripe, requestOptions } = await getBookingStripe();
    await applyVerifiedSession(
      await stripe.checkout.sessions.retrieve(
        payment.stripe_session_id,
        {},
        requestOptions,
      ),
      requestOptions.stripeAccount ?? null,
    );
    await prisma.bookingPayment.updateMany({
      where: { id, status: "pending" },
      data: { updatedAt: new Date() },
    });
  }
  // Notification failures never turn a received payment into a failed checkout.
  try {
    await deliverPaymentNotification(id);
  } catch {
    console.error(
      "[booking-payments] Courriel en attente de nouvelle tentative",
      id,
    );
  }
};
export const publicPaymentStatus = async (
  id: string,
  token: string,
  cancel = false,
) => {
  const payment = await prisma.bookingPayment.findUnique({
    where: {
      id,
      access_token_hash: tokenHash(token),
      stripe_mode: bookingStripePlatformConfig()?.mode ?? "disabled",
    },
  });
  if (!payment)
    throw Object.assign(new Error("Paiement introuvable."), {
      statusCode: 404,
    });
  if (cancel && payment.status === "pending" && payment.stripe_session_id) {
    const { stripe, requestOptions } = await getBookingStripe();
    // Expire Stripe first. Returning via cancel_url alone never releases a payable session.
    try {
      await applyVerifiedSession(
        await stripe.checkout.sessions.expire(
          payment.stripe_session_id,
          {},
          requestOptions,
        ),
        requestOptions.stripeAccount ?? null,
      );
    } catch {
      await refreshPayment(id);
    }
  } else await refreshPayment(id);
  const updated = await prisma.bookingPayment.findUniqueOrThrow({
    where: { id },
    include: { booking_request: { include: { gite: true } } },
  });
  const confirmed =
    updated.booking_request?.status === "approved" && updated.status === "paid";
  return {
    status: updated.status,
    confirmed,
    purpose: updated.purpose,
    amount_paid: updated.paid_amount_cents / 100,
    total: updated.total_cents / 100,
    remaining:
      Math.max(0, updated.total_cents - updated.paid_amount_cents) / 100,
    reference: updated.booking_request_id,
    ...(confirmed && updated.booking_request
      ? {
          confirmation: await buildBookingConfirmation(
            hydrateBookingRequest(updated.booking_request),
            updated,
          ),
        }
      : {}),
  };
};

export const reconcileBookingPayments = async () => {
  const config = bookingStripePlatformConfig();
  if (!config) return;
  const legacy = bookingStripeConfig();
  const connections = await systemPrisma.stripeConnection.findMany({
    where: { mode: config.mode, charges_enabled: true },
    select: { organization_id: true },
  });
  const ids = new Set([
    ...(legacy ? [legacy.organizationId] : []),
    ...connections.map((connection) => connection.organization_id),
  ]);
  for (const organizationId of ids)
    await runWithOrganization({ organizationId, source: "job" }, async () => {
      const rows = await prisma.bookingPayment.findMany({
        where: {
          stripe_mode: config.mode,
          OR: [
            { status: { in: ["pending", "creating"] } },
            {
              status: {
                in: [
                  "paid",
                  "requires_review",
                  "refunded",
                  "partially_refunded",
                ],
              },
              notification_sent_at: null,
            },
          ],
        },
        orderBy: { updatedAt: "asc" },
        take: 25,
      });
      for (const row of rows) {
        try {
          await refreshPayment(row.id);
        } catch {
          console.error("[booking-payments] Rapprochement à réessayer", row.id);
        }
      }
    });
};
let timer: NodeJS.Timeout | undefined;
export const startBookingPaymentsWorker = () => {
  if (
    timer ||
    (!bookingStripePlatformConfig() && !env.ORGANIZATION_JOB_WORKER_ENABLED)
  )
    return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (env.ORGANIZATION_JOB_WORKER_ENABLED)
        await runContractConfirmationJobBatch();
      await reconcileBookingPayments();
      if (
        env.ORGANIZATION_JOB_WORKER_ENABLED &&
        bookingStripePlatformConfig()
      ) {
        const legacy = bookingStripeConfig();
        const connections = await systemPrisma.stripeConnection.findMany({
          where: { mode: bookingStripePlatformConfig()!.mode },
          select: { organization_id: true },
        });
        const ids = new Set([
          ...(legacy ? [legacy.organizationId] : []),
          ...connections.map((connection) => connection.organization_id),
        ]);
        for (const organizationId of ids)
          await runWithOrganization(
            { organizationId, source: "job" },
            async () => {
              await runBookingSmsJobBatch();
              await runBookingTelegramJobBatch();
            },
          );
      }
    } finally {
      running = false;
    }
  };
  void tick().catch(() =>
    console.error("[booking-payments] Rapprochement indisponible"),
  );
  timer = setInterval(
    () =>
      void tick().catch(() =>
        console.error("[booking-payments] Rapprochement indisponible"),
      ),
    60_000,
  );
  timer.unref();
};
