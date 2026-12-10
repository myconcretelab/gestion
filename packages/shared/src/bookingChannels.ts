import { z } from "zod";
import { otaChannelSchema, type OtaChannel } from "./ota.js";
import { BOOKING_SOURCES } from "./reservationPayments.js";
import {
  touristTaxCollectionRuleSchema,
  type TouristTaxCollectionRule,
} from "./touristTaxCollection.js";

export const BOOKING_CHANNEL_TEMPLATES = [
  "Airbnb",
  "Gites de France",
  "Booking.com",
  "Abritel",
  "HomeExchange",
] as const;

export const defaultBookingChannelLabel = (key: string) =>
  key === "Gites de France" ? "Gîtes de France" : key;

export const bookingSourceSchema = z.string().trim().min(1).max(100);

export type BookingChannelOption = {
  key: string;
  label: string;
  archived: boolean;
};

export const DEFAULT_BOOKING_CHANNEL_OPTIONS: BookingChannelOption[] =
  BOOKING_SOURCES.map((key) => ({
    key,
    label: defaultBookingChannelLabel(key),
    archived: false,
  }));

export type BookingChannel = BookingChannelOption & {
  color: string;
  payment: OtaChannel | null;
  tax: TouristTaxCollectionRule;
};

export const bookingChannelMetadataSchema = z
  .object({
    label: bookingSourceSchema,
    color: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i, "Choisissez une couleur valide."),
    archived: z.boolean(),
  })
  .strict();

export const bookingChannelUpdateSchema = bookingChannelMetadataSchema
  .extend({
    // The key stays in every historical reference and in each subsystem's settings.
    payment: otaChannelSchema.optional(),
    tax: touristTaxCollectionRuleSchema.omit({ source: true }),
    revision: z.string().min(1),
  })
  .strict();

export const bookingChannelCreateSchema = z
  .object({
    label: bookingSourceSchema,
  })
  .strict();

export type BookingChannelUpdate = z.infer<typeof bookingChannelUpdateSchema>;
export type BookingChannelsResponse = {
  channels: BookingChannel[];
  revision: string;
  automaticPlatformPayments: boolean;
};
