import { createHash } from "node:crypto";
import {
  BOOKING_SOURCES,
  RESERVATION_PAYMENT_METHODS,
  bookingChannelMatchKey,
  bookingChannelMetadataSchema,
  defaultBookingChannelLabel,
  touristTaxCollectionRule,
  type BookingChannelsResponse,
  type BookingChannelUpdate,
  type OtaChannel,
} from "@contrats/shared";
import { z } from "zod";
import prisma, { type TenantTransactionClient } from "../db/prisma.js";
import { writeRuntimeSetting } from "../modules/organizations/runtimeSettings.js";
import { getOrganizationId } from "./organizationContext.js";
import {
  readReservationPaymentSettings,
  reservationPaymentSettingsDefinition,
} from "./reservationPaymentSettings.js";
import {
  readTouristTaxCollectionSettings,
  touristTaxCollectionDefinition,
} from "./touristTaxCollection.js";
import { readSourceColorSettings } from "./sourceColorSettings.js";

const catalogDefinition = {
  key: "booking-channels",
  version: 1,
  schema: z.array(bookingChannelMetadataSchema.extend({ key: z.string() })),
  defaultValue: [],
};
const specialSources = new Set(["Direct", "Autre", "À préciser"]);
const reservedNames = new Set(
  RESERVATION_PAYMENT_METHODS.filter((name) => name !== "Autre").map(
    bookingChannelMatchKey,
  ),
);
const findMatch = <T>(items: T[], key: string, getKey: (item: T) => string) =>
  items.find((item) => getKey(item) === key) ??
  items.find(
    (item) =>
      bookingChannelMatchKey(getKey(item)) === bookingChannelMatchKey(key),
  );
const error = (message: string, status: number) =>
  Object.assign(new Error(message), { status });
const conflict = () =>
  error(
    "Les réglages des canaux ont changé. Rechargez la page avant de réessayer.",
    409,
  );

export async function readBookingChannelMetadata(
  db: TenantTransactionClient = prisma,
) {
  const stored = await db.organizationRuntimeSetting.findFirst({
    where: { key: catalogDefinition.key },
  });
  const value = stored?.value_json;
  return value == null
    ? []
    : catalogDefinition.schema.parse(
        typeof value === "string" ? JSON.parse(value) : value,
      );
}

export async function readBookingSourceColors() {
  const { colors } = readSourceColorSettings();
  const channels = await readBookingChannelMetadata();
  const overrides = new Map(
    channels.map(({ key, color }) => [bookingChannelMatchKey(key), color]),
  );
  return Object.fromEntries([
    ...Object.entries(colors).map(([label, color]) => [
      label,
      overrides.get(bookingChannelMatchKey(label)) ?? color,
    ]),
    ...channels.map(({ key, color }) => [key, color]),
  ]);
}

async function readChannelSettings(db: TenantTransactionClient) {
  const [metadata, payments, tax, reservations, calendars] = await Promise.all([
    readBookingChannelMetadata(db),
    readReservationPaymentSettings(db),
    readTouristTaxCollectionSettings(db),
    db.reservation.groupBy({
      by: ["booking_source"],
      where: { booking_source: { not: null } },
    }),
    db.icalSource.groupBy({ by: ["type"] }),
  ]);
  const colors = readSourceColorSettings().colors;
  const keys = new Map<string, string>(
    BOOKING_SOURCES.map((key) => [bookingChannelMatchKey(key), key]),
  );
  for (const raw of [
    ...metadata.map((channel) => channel.key),
    ...(payments.platforms ?? []).map((channel) => channel.name),
    ...tax.rules.map((rule) => rule.source),
    ...reservations.map((reservation) => reservation.booking_source ?? ""),
    ...calendars.map((calendar) => calendar.type),
    ...Object.keys(colors),
  ]) {
    const key = raw.trim();
    const match = bookingChannelMatchKey(key);
    if (
      key.length <= 100 &&
      match &&
      !reservedNames.has(match) &&
      !keys.has(match)
    ) {
      keys.set(match, key);
    }
  }
  const response: BookingChannelsResponse = {
    channels: [...keys.values()].map((key) => {
      const saved = metadata.find((channel) => channel.key === key);
      const pricing = findMatch(
        payments.platforms ?? [],
        key,
        (channel) => channel.name,
      );
      const taxRule = findMatch(tax.rules, key, (rule) => rule.source);
      const legacyColor = findMatch(
        Object.entries(colors),
        key,
        ([source]) => source,
      )?.[1];
      return {
        key,
        label: saved?.label ?? defaultBookingChannelLabel(key),
        color:
          saved?.color ??
          legacyColor ??
          (key === "Direct" ? "#247595" : "#D3D3D3"),
        archived: saved?.archived ?? false,
        payment: pricing ?? null,
        tax: {
          ...(taxRule ?? touristTaxCollectionRule(key, tax)),
          source: key,
        },
      };
    }),
    revision: createHash("sha256")
      .update(JSON.stringify([metadata, payments, tax, colors]))
      .digest("hex"),
    automaticPlatformPayments:
      payments.platform_payments_received_automatically,
  };
  return { response, metadata, payments, tax };
}

export async function listBookingChannels(
  db: TenantTransactionClient = prisma,
) {
  return (await readChannelSettings(db)).response;
}

export async function listBookingChannelDefaults() {
  const { response, payments, tax } = await readChannelSettings(prisma);
  const channels = response.channels.map(({ key, label, archived }) => ({
    key,
    label,
    archived,
  }));
  return {
    ...tax,
    channels,
    sources: [
      ...new Set([
        ...channels.map(({ key }) => key),
        ...(payments.platforms ?? []).map(({ name }) => name),
        ...tax.rules.map(({ source }) => source),
      ]),
    ],
  };
}

function assertUniqueLabel(
  channels: BookingChannelsResponse["channels"],
  label: string,
  key?: string,
) {
  const match = bookingChannelMatchKey(label);
  if (!match || reservedNames.has(match)) {
    throw error(
      "Choisissez un nom de canal distinct des modes de paiement.",
      400,
    );
  }
  if (
    channels.some(
      (channel) =>
        channel.key !== key &&
        [channel.key, channel.label].some(
          (value) => bookingChannelMatchKey(value) === match,
        ),
    )
  ) {
    throw error("Ce nom de canal est déjà utilisé.", 409);
  }
}

async function changeChannels<T>(
  action: (db: TenantTransactionClient) => Promise<T>,
) {
  try {
    return await prisma.$transaction(action, {
      isolationLevel: "Serializable",
    });
  } catch (reason) {
    if (
      reason &&
      typeof reason === "object" &&
      "code" in reason &&
      ["P1008", "P2002", "P2028", "P2034"].includes(String(reason.code))
    )
      throw conflict();
    throw reason;
  }
}

export async function createBookingChannel(label: string) {
  return changeChannels(async (db) => {
    const { response, metadata } = await readChannelSettings(db);
    assertUniqueLabel(response.channels, label);
    const channel = { key: label, label, color: "#D3D3D3", archived: false };
    await writeRuntimeSetting(
      getOrganizationId(),
      catalogDefinition,
      [...metadata, channel],
      db,
    );
    return { key: channel.key, ...(await listBookingChannels(db)) };
  });
}

export async function updateBookingChannel(
  key: string,
  input: BookingChannelUpdate,
) {
  return changeChannels(async (db) => {
    const { response, metadata, payments, tax } = await readChannelSettings(db);
    const current = response.channels.find((channel) => channel.key === key);
    if (!current) throw error("Canal introuvable.", 404);
    if (input.revision !== response.revision) throw conflict();

    const { label, color, archived } = input;
    assertUniqueLabel(response.channels, label, key);
    if (
      specialSources.has(key) &&
      (archived || label !== current.label || input.payment)
    ) {
      throw error(
        "Cette origine système conserve son nom et reste disponible.",
        400,
      );
    }

    const organizationId = getOrganizationId();
    await writeRuntimeSetting(
      organizationId,
      catalogDefinition,
      [
        ...metadata.filter((channel) => channel.key !== key),
        { key, label, color, archived },
      ],
      db,
    );

    const previousPayment = current.payment;
    const payment: OtaChannel | undefined = input.payment && {
      ...input.payment,
      name: previousPayment?.name ?? key,
    };
    if (payment) {
      const platforms = (payments.platforms ?? []).filter(
        (item) => item.name !== previousPayment?.name,
      );
      platforms.push(payment);
      if (platforms.length > 30)
        throw error(
          "Le nombre maximal de canaux avec des règlements est atteint.",
          400,
        );
      await writeRuntimeSetting(
        organizationId,
        reservationPaymentSettingsDefinition,
        { ...payments, platforms },
        db,
      );
    }

    if (
      input.tax.collector !== current.tax.collector ||
      input.tax.price !== current.tax.price
    ) {
      const previousTax = findMatch(tax.rules, key, (rule) => rule.source);
      const rules = tax.rules.filter((rule) => rule !== previousTax);
      await writeRuntimeSetting(
        organizationId,
        touristTaxCollectionDefinition,
        {
          rules: [
            ...rules,
            { ...input.tax, source: previousTax?.source ?? key },
          ],
        },
        db,
      );
    }
    return listBookingChannels(db);
  });
}
