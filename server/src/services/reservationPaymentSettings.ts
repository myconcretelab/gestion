import { z } from "zod";
import {
  DEFAULT_RESERVATION_PAYMENT_SHORTCUTS,
  RESERVATION_PAYMENT_METHODS,
  otaChannelSchema,
  type OtaChannel,
  type ReservationPaymentSettings,
} from "@contrats/shared";
import prisma, { type TenantTransactionClient } from "../db/prisma.js";
import { getOrganizationId } from "./organizationContext.js";
import { writeRuntimeSetting } from "../modules/organizations/runtimeSettings.js";

export const reservationPaymentSettingsSchema = z
  .object({
    platform_payments_received_automatically: z.boolean(),
    platforms: z.array(otaChannelSchema).max(30).refine(items => new Set(items.map(item => item.name.toLocaleLowerCase())).size === items.length, "Chaque canal doit être unique.").optional(),
    first_payment_default: z.enum(["full", "deposit"]).default("full"),
    shortcuts: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(80),
            label: z.string().trim().min(1).max(12),
            target: z.enum(["remaining", "deposit"]),
            method: z.enum(RESERVATION_PAYMENT_METHODS),
            color: z
              .string()
              .regex(/^#[0-9a-f]{6}$/i, "Choisissez une couleur valide."),
          })
          .strict(),
      )
      .max(20)
      .refine(
        (items) => new Set(items.map((item) => item.id)).size === items.length,
        "Chaque raccourci doit avoir un identifiant unique.",
      )
      .default(() =>
        DEFAULT_RESERVATION_PAYMENT_SHORTCUTS.map((item) => ({ ...item })),
      ),
  })
  .strict();
export const reservationPaymentSettingsDefinition = {
  key: "reservation-payments",
  version: 1,
  schema: reservationPaymentSettingsSchema,
  defaultValue: reservationPaymentSettingsSchema.parse({
    platform_payments_received_automatically: true,
  }),
};
const definition = reservationPaymentSettingsDefinition;

const decodeSettings = (row: { value_json: unknown } | null) => row
  ? definition.schema.parse(typeof row.value_json === "string" ? JSON.parse(row.value_json) : row.value_json)
  : definition.defaultValue;

export const readReservationPaymentSettings = async (
  db: TenantTransactionClient = prisma,
) => {
  const row = await db.organizationRuntimeSetting.findFirst({
    where: { key: definition.key },
  });
  return decodeSettings(row);
};
export const saveReservationPaymentSettings = (value: unknown) =>
  writeRuntimeSetting(getOrganizationId(), definition, value);

const generalPaymentSettingsSchema = reservationPaymentSettingsSchema
  .omit({ platforms: true });

export async function saveGeneralReservationPaymentSettings(value: unknown) {
  const general = generalPaymentSettingsSchema.parse(value);
  return prisma.$transaction(async (db) => {
    const current = await readReservationPaymentSettings(db);
    return writeRuntimeSetting(getOrganizationId(), definition, { ...current, ...general }, db);
  }, { isolationLevel: "Serializable" });
}

export async function saveReservationCommissionChannel(
  db: TenantTransactionClient,
  expected: ReservationPaymentSettings,
  channel: OtaChannel,
) {
  const row = await db.organizationRuntimeSetting.findFirst({ where: { key: definition.key } });
  const current = decodeSettings(row);
  const conflict = () => Object.assign(new Error("Les paramètres du canal ont changé. Rechargez la commission avant de réessayer."), { statusCode: 409 });
  if (JSON.stringify(current) !== JSON.stringify(expected)) throw conflict();
  const channels = current.platforms ?? [];
  const next = definition.schema.parse({
    ...current,
    platforms: channels.some((item) => item.name === channel.name)
      ? channels.map((item) => item.name === channel.name ? channel : item)
      : [...channels, channel],
  });
  const data = { value_json: JSON.stringify(next), version: definition.version };
  if (row) {
    const updated = await db.organizationRuntimeSetting.updateMany({
      where: { id: row.id, value_json: { equals: row.value_json ?? "" } },
      data,
    });
    if (!updated.count) throw conflict();
  } else {
    await db.organizationRuntimeSetting.create({
      data: { organization_id: getOrganizationId(), key: definition.key, ...data },
    });
  }
}
