import Stripe from "stripe";
import { getOrganizationId } from "../organizations/context.js";
import prisma from "../../db/prisma.js";

// Booking payments never reuse the SaaS subscription key.
const parseBookingStripeConfig = (secret: string, webhookSecret: string) => {
  // Never infer live payments from NODE_ENV or from a key alone.
  const mode = process.env.BOOKING_STRIPE_MODE || "test";
  if (mode !== "test" && mode !== "live") return null;
  if (mode === "live" && process.env.NODE_ENV !== "production") return null;
  const livemode = mode === "live";
  const returnUrl = process.env.BOOKING_STRIPE_RETURN_URL || "";
  if (
    !["sk", "rk"].some((prefix) => secret.startsWith(`${prefix}_${mode}_`)) ||
    !returnUrl
  )
    return null;
  if (
    process.env.NODE_ENV === "production" &&
    !webhookSecret.startsWith("whsec_")
  )
    return null;
  try {
    const url = new URL(returnUrl);
    if (url.username || url.password || url.hash || url.search) return null;
    if (
      livemode &&
      (url.hostname.endsWith(".local") ||
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
      return null;
    if (
      url.protocol !== "https:" &&
      !(
        process.env.NODE_ENV !== "production" &&
        url.protocol === "http:" &&
        (url.hostname.endsWith(".local") ||
          ["localhost", "127.0.0.1"].includes(url.hostname))
      )
    )
      return null;
  } catch {
    return null;
  }
  return {
    mode,
    livemode,
    secret,
    returnUrl,
    webhookSecret,
  };
};
const legacyStripeConfig = () =>
  parseBookingStripeConfig(
    process.env.BOOKING_STRIPE_SECRET_KEY || "",
    process.env.BOOKING_STRIPE_WEBHOOK_SECRET || "",
  );
export const bookingStripeConnectConfig = () =>
  parseBookingStripeConfig(
    process.env.BOOKING_STRIPE_CONNECT_SECRET_KEY || "",
    process.env.BOOKING_STRIPE_CONNECT_WEBHOOK_SECRET || "",
  );
export const bookingStripePlatformConfig = () =>
  bookingStripeConnectConfig() ?? legacyStripeConfig();
export const bookingStripeConfig = () => {
  const platform = legacyStripeConfig();
  const organizationId = process.env.BOOKING_STRIPE_ORGANIZATION_ID || "";
  const accountId = process.env.BOOKING_STRIPE_ACCOUNT_ID || "";
  return platform &&
    organizationId &&
    accountId &&
    (process.env.NODE_ENV !== "production" ||
      platform.webhookSecret.startsWith("whsec_"))
    ? { ...platform, organizationId, accountId }
    : null;
};
export const bookingPaymentsEnabled = async () => {
  const platform = bookingStripeConnectConfig();
  const connected = await prisma.stripeConnection.findUnique({
    where: { organization_id: getOrganizationId() },
  });
  if (connected)
    return (
      Boolean(platform) &&
      connected.mode === platform?.mode &&
      connected.charges_enabled
    );
  return bookingStripeConfig()?.organizationId === getOrganizationId();
};
let cached:
  { secret: string; stripe: Stripe; legacyAccountId?: string } | undefined;
export const getBookingMerchant = async () => {
  const platform = bookingStripeConnectConfig();
  const connected = await prisma.stripeConnection.findUnique({
    where: { organization_id: getOrganizationId() },
  });
  const legacy = bookingStripeConfig();
  const config =
    connected && connected.mode === platform?.mode
      ? {
          ...platform!,
          accountId: connected.account_id,
          organizationId: getOrganizationId(),
        }
      : legacy?.organizationId === getOrganizationId()
        ? legacy
        : null;
  if (
    !config ||
    (connected &&
      (!connected.charges_enabled || connected.mode !== platform?.mode))
  ) {
    throw Object.assign(
      new Error(
        "Le paiement en ligne n’est pas disponible actuellement. Choisissez le paiement sur place.",
      ),
      { statusCode: 503, code: "booking_payments_disabled" },
    );
  }
  return {
    config,
    connected: Boolean(connected),
    requestOptions: (connected
      ? { stripeAccount: config.accountId }
      : {}) as Stripe.RequestOptions,
  };
};
export const getBookingStripe = async () => {
  const { config, connected, requestOptions } = await getBookingMerchant();
  if (
    !cached ||
    cached.secret !== config.secret ||
    (!connected && cached.legacyAccountId !== config.accountId)
  ) {
    const stripe = new Stripe(config.secret, {
      maxNetworkRetries: 2,
      timeout: 15_000,
    });
    if (!connected) {
      const account = await stripe.accounts.retrieve(null);
      if (account.id !== config.accountId)
        throw new Error("Compte Stripe des réservations incorrect.");
    }
    cached = {
      secret: config.secret,
      stripe,
      legacyAccountId: connected ? undefined : config.accountId,
    };
  }
  return {
    stripe: cached.stripe,
    config,
    connected: Boolean(connected),
    requestOptions: (connected
      ? { stripeAccount: config.accountId }
      : {}) as Stripe.RequestOptions,
  };
};
