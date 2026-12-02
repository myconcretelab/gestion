import { syncManagedContractPayments } from "../reservationPayments/ledger.js";
import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import Stripe from "stripe";
import { z } from "zod";
import prisma from "../../db/prisma.js";
import { systemPrisma } from "../../db/prisma.js";
import { runWithOrganization } from "../organizations/context.js";
import { bookingStripeConfig, bookingStripeConnectConfig } from "./provider.js";
import {
  applyVerifiedSession,
  deliverPaymentNotification,
  publicPaymentStatus,
} from "./service.js";

export const bookingPaymentRouter = Router();
bookingPaymentRouter.post("/payments/status", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const input = z
      .object({
        payment_id: z.string().min(1).max(100),
        token: z.string().min(40).max(100),
        cancel: z.boolean().optional(),
      })
      .parse(req.body);
    const payment = await systemPrisma.bookingPayment.findUnique({
      where: { id: input.payment_id },
      select: { organization_id: true },
    });
    if (!payment)
      return res.status(404).json({ error: "Paiement introuvable." });
    res.json(
      await runWithOrganization(
        { organizationId: payment.organization_id, source: "public-token" },
        () => publicPaymentStatus(input.payment_id, input.token, input.cancel),
      ),
    );
  } catch (error) {
    next(error);
  }
});

export const bookingStripeWebhook = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const connectConfig = bookingStripeConnectConfig();
  const legacy = bookingStripeConfig();
  if (!connectConfig && !legacy)
    return res.status(503).json({ error: "Paiements non configurés." });
  if (!Buffer.isBuffer(req.body))
    return res.status(400).json({ error: "Corps brut requis." });
  let event: Stripe.Event;
  let connectEvent = false;
  try {
    const signature = String(req.headers["stripe-signature"] || "");
    try {
      if (!connectConfig) throw new Error("Connect not configured");
      event = new Stripe(connectConfig.secret).webhooks.constructEvent(
        req.body,
        signature,
        connectConfig.webhookSecret,
      );
      connectEvent = true;
    } catch {
      if (!legacy) throw new Error("Legacy not configured");
      event = new Stripe(legacy.secret).webhooks.constructEvent(
        req.body,
        signature,
        legacy.webhookSecret,
      );
    }
  } catch {
    return res.status(400).json({ error: "Signature Stripe invalide." });
  }
  const config = connectEvent ? connectConfig! : legacy!;
  if (event.livemode !== config.livemode)
    return res.status(400).json({ error: "Mode Stripe incorrect." });
  const accountId = connectEvent ? (event.account ?? null) : null;
  if (connectEvent && !accountId && event.type !== "account.updated")
    return res.status(400).json({ error: "Compte Stripe absent." });
  if (!connectEvent && event.account && event.account !== legacy?.accountId)
    return res.status(400).json({ error: "Compte Stripe incorrect." });
  try {
    if (
      event.type === "account.updated" ||
      event.type === "account.application.deauthorized"
    ) {
      const account = event.data.object as Stripe.Account;
      const id = accountId || account.id;
      if (id) {
        if (event.type === "account.application.deauthorized")
          await systemPrisma.stripeConnection.deleteMany({
            where: { account_id: id, mode: config.mode },
          });
        else
          await systemPrisma.stripeConnection.updateMany({
            where: { account_id: id, mode: config.mode },
            data: {
              charges_enabled: Boolean(account.charges_enabled),
              details_submitted: Boolean(account.details_submitted),
            },
          });
      }
      return res.json({ received: true });
    }
    let organizationId: string | null = null;
    if (
      [
        "checkout.session.completed",
        "checkout.session.async_payment_succeeded",
        "checkout.session.expired",
      ].includes(event.type)
    ) {
      const session = event.data.object as Stripe.Checkout.Session;
      const id = session.metadata?.booking_payment_id;
      const payment = id
        ? await systemPrisma.bookingPayment.findUnique({
            where: { id },
            select: { organization_id: true, stripe_account_id: true },
          })
        : null;
      if (!payment || payment.stripe_account_id !== accountId)
        return res.json({ received: true });
      organizationId = payment.organization_id;
    } else if (event.type === "charge.refunded") {
      const charge = event.data.object as Stripe.Charge;
      const intent =
        typeof charge.payment_intent === "string"
          ? charge.payment_intent
          : charge.payment_intent?.id;
      const payment = intent
        ? await systemPrisma.bookingPayment.findFirst({
            where: {
              stripe_account_id: accountId,
              OR: [
                { stripe_payment_intent: intent },
                ...(charge.metadata?.booking_payment_id
                  ? [
                      {
                        id: charge.metadata.booking_payment_id,
                        stripe_payment_intent: null,
                      },
                    ]
                  : []),
              ],
            },
            select: { organization_id: true },
          })
        : null;
      if (!payment) return res.json({ received: true });
      organizationId = payment.organization_id;
    } else return res.json({ received: true });
    if (
      !organizationId ||
      (!connectEvent && organizationId !== legacy?.organizationId)
    )
      return res.status(400).json({ error: "Organisation Stripe incorrecte." });
    await runWithOrganization({ organizationId, source: "job" }, async () => {
      if (
        [
          "checkout.session.completed",
          "checkout.session.async_payment_succeeded",
          "checkout.session.expired",
        ].includes(event.type)
      ) {
        const session = event.data.object as Stripe.Checkout.Session;
        await applyVerifiedSession(session, accountId);
        const id = session.metadata?.booking_payment_id;
        if (id) {
          try {
            await deliverPaymentNotification(id);
          } catch {
            console.error("[booking-payments] Courriel différé", id);
          }
        }
      }
      if (event.type === "charge.refunded") {
        const charge = event.data.object as Stripe.Charge;
        const intent =
          typeof charge.payment_intent === "string"
            ? charge.payment_intent
            : charge.payment_intent?.id;
        if (intent) {
          // Refund events may arrive out of order: the cumulative refunded total only increases.
          await prisma.bookingPayment.updateMany({
            where: {
              stripe_mode: config.mode,
              stripe_account_id: accountId,
              OR: [
                { stripe_payment_intent: intent },
                ...(charge.metadata?.booking_payment_id
                  ? [
                      {
                        id: charge.metadata.booking_payment_id,
                        stripe_payment_intent: null,
                      },
                    ]
                  : []),
              ],
              refunded_amount_cents: { lt: charge.amount_refunded },
            },
            data: {
              refunded_amount_cents: charge.amount_refunded,
              status: charge.refunded ? "refunded" : "partially_refunded",
              notification_sent_at: null,
            },
          });
          const refundedPayments = await prisma.bookingPayment.findMany({
            where: {
              stripe_mode: config.mode,
              stripe_account_id: accountId,
              stripe_payment_intent: intent,
            },
            include: { booking_request: true },
          });
          for (const payment of refundedPayments) {
            const reservationId =
              payment.reservation_id ||
              payment.booking_request?.approved_reservation_id;
            if (reservationId) await syncManagedContractPayments(reservationId);
          }
        }
      }
    });
    res.json({ received: true });
  } catch (error) {
    next(error);
  }
};
