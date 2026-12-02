import crypto from "node:crypto";
import { Router } from "express";
import Stripe from "stripe";
import { env } from "../../config/env.js";
import prisma, { systemPrisma } from "../../db/prisma.js";
import {
  getAuthenticatedAppUser,
  getServerAuthSessionFromRequest,
} from "../../services/serverAuth.js";
import { getOrganizationId } from "../organizations/context.js";
import { bookingStripeConnectConfig } from "./provider.js";

export const stripeConnectRouter = Router();
const stateHash = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");
const settingsUrl = (result: string) =>
  new URL(`/parametres/reglements?stripe=${result}`, env.APP_PUBLIC_URL).href;
const redirectUri = () =>
  new URL("/api/settings/stripe-connect/callback", env.APP_PUBLIC_URL).href;
const clientId = () => process.env.BOOKING_STRIPE_CONNECT_CLIENT_ID || "";
const platform = () => {
  const config = bookingStripeConnectConfig();
  if (
    !config ||
    !clientId().startsWith("ca_") ||
    (env.NODE_ENV === "production" &&
      !process.env.BOOKING_STRIPE_CONNECT_WEBHOOK_SECRET?.startsWith("whsec_"))
  )
    throw Object.assign(new Error("Stripe Connect n’est pas configuré."), {
      status: 503,
    });
  return config;
};

stripeConnectRouter.get("/", async (_req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const config = bookingStripeConnectConfig();
    const connection = await prisma.stripeConnection.findUnique({
      where: { organization_id: getOrganizationId() },
    });
    res.json({
      available: Boolean(
        config &&
        clientId().startsWith("ca_") &&
        (env.NODE_ENV !== "production" ||
          process.env.BOOKING_STRIPE_CONNECT_WEBHOOK_SECRET?.startsWith(
            "whsec_",
          )),
      ),
      mode: config?.mode ?? null,
      accountId: connection?.account_id ?? null,
      connected: Boolean(connection && connection.mode === config?.mode),
      paymentsEnabled: Boolean(
        connection &&
        connection.mode === config?.mode &&
        connection.charges_enabled,
      ),
      detailsSubmitted: connection?.details_submitted ?? false,
    });
  } catch (error) {
    next(error);
  }
});

stripeConnectRouter.post("/start", async (req, res, next) => {
  try {
    platform();
    const session = await getServerAuthSessionFromRequest(req);
    const user = await getAuthenticatedAppUser(req);
    if (!session || !user?.permissions.isOwner)
      return res.status(403).json({
        error: "Seul le propriétaire de l’espace peut connecter Stripe.",
      });
    if (
      await prisma.bookingPayment.count({
        where: { status: { in: ["creating", "pending"] } },
      })
    )
      return res.status(409).json({
        error:
          "Des paiements sont encore en cours. Attendez leur clôture avant de changer de compte Stripe.",
      });
    await prisma.stripeOAuthState.deleteMany({
      where: { organization_id: getOrganizationId(), user_id: session.userId },
    });
    const state = crypto.randomBytes(32).toString("base64url");
    await prisma.stripeOAuthState.create({
      data: {
        state_hash: stateHash(state),
        organization_id: getOrganizationId(),
        user_id: session.userId,
        expires_at: new Date(Date.now() + 10 * 60_000),
      },
    });
    const url = new URL("https://connect.stripe.com/oauth/authorize");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId());
    url.searchParams.set("scope", "read_write");
    url.searchParams.set("redirect_uri", redirectUri());
    url.searchParams.set("state", state);
    res.json({ url: url.href });
  } catch (error) {
    next(error);
  }
});

stripeConnectRouter.get("/callback", async (req, res, next) => {
  try {
    const config = platform();
    const session = await getServerAuthSessionFromRequest(req);
    const user = await getAuthenticatedAppUser(req);
    const state = typeof req.query.state === "string" ? req.query.state : "";
    if (
      !session ||
      !user?.permissions.isOwner ||
      !/^[A-Za-z0-9_-]{43}$/.test(state)
    )
      return res.redirect(303, settingsUrl("invalid"));
    const consumed = await prisma.stripeOAuthState.deleteMany({
      where: {
        state_hash: stateHash(state),
        organization_id: session.organizationId,
        user_id: session.userId,
        expires_at: { gt: new Date() },
      },
    });
    if (consumed.count !== 1) return res.redirect(303, settingsUrl("invalid"));
    if (req.query.error) return res.redirect(303, settingsUrl("cancelled"));
    if (
      await prisma.bookingPayment.count({
        where: { status: { in: ["creating", "pending"] } },
      })
    )
      return res.redirect(303, settingsUrl("pending-payments"));
    const code = typeof req.query.code === "string" ? req.query.code : "";
    if (!code || req.query.scope !== "read_write")
      return res.redirect(303, settingsUrl("invalid"));
    const stripe = new Stripe(config.secret);
    const token = await stripe.oauth.token({
      grant_type: "authorization_code",
      code,
    });
    if (token.livemode !== config.livemode || !token.stripe_user_id)
      return res.redirect(303, settingsUrl("invalid"));
    const account = await stripe.accounts.retrieve(token.stripe_user_id);
    const existing = await prisma.stripeConnection.findUnique({
      where: { organization_id: getOrganizationId() },
    });
    if (existing && existing.account_id !== account.id) {
      const active = await prisma.bookingPayment.count({
        where: { status: { in: ["creating", "pending"] } },
      });
      if (active) return res.redirect(303, settingsUrl("pending-payments"));
    }
    const claimed = await systemPrisma.stripeConnection.findUnique({
      where: { account_id: account.id },
    });
    if (claimed && claimed.organization_id !== getOrganizationId())
      return res.redirect(303, settingsUrl("already-connected"));
    await prisma.stripeConnection.upsert({
      where: { organization_id: getOrganizationId() },
      update: {
        account_id: account.id,
        mode: config.mode,
        charges_enabled: Boolean(account.charges_enabled),
        details_submitted: Boolean(account.details_submitted),
      },
      create: {
        organization_id: getOrganizationId(),
        account_id: account.id,
        mode: config.mode,
        charges_enabled: Boolean(account.charges_enabled),
        details_submitted: Boolean(account.details_submitted),
      },
    });
    res.redirect(303, settingsUrl("connected"));
  } catch (error) {
    console.error(
      "[stripe-connect] OAuth callback failed",
      error instanceof Error ? error.name : "unknown",
    );
    res.redirect(303, settingsUrl("invalid"));
  }
});

stripeConnectRouter.post("/disconnect", async (req, res, next) => {
  try {
    const config = platform();
    const user = await getAuthenticatedAppUser(req);
    if (!user?.permissions.isOwner)
      return res.status(403).json({
        error: "Seul le propriétaire de l’espace peut déconnecter Stripe.",
      });
    const connection = await prisma.stripeConnection.findUnique({
      where: { organization_id: getOrganizationId() },
    });
    if (!connection) return res.json({ disconnected: true });
    const pending = await prisma.bookingPayment.count({
      where: { status: { in: ["creating", "pending"] } },
    });
    if (pending)
      return res.status(409).json({
        error:
          "Des paiements sont encore en cours. Attendez leur clôture avant de déconnecter Stripe.",
      });
    await prisma.stripeConnection.updateMany({
      where: {
        organization_id: getOrganizationId(),
        account_id: connection.account_id,
      },
      data: { charges_enabled: false },
    });
    await new Stripe(config.secret).oauth.deauthorize({
      client_id: clientId(),
      stripe_user_id: connection.account_id,
    });
    await prisma.stripeConnection.deleteMany({
      where: {
        organization_id: getOrganizationId(),
        account_id: connection.account_id,
      },
    });
    res.json({ disconnected: true });
  } catch (error) {
    next(error);
  }
});
