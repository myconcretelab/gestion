import { useEffect, useState } from "react";
import {
  bookingChannelMatchKey,
  DEFAULT_BOOKING_CHANNEL_OPTIONS,
  defaultBookingChannelLabel,
  type BookingChannelOption,
  type TouristTaxCollectionResponse,
} from "@contrats/shared";
import { apiFetch } from "./api";

/** The platform catalog is shared with payment and tourist-tax settings. */
export function useBookingSourceOptions() {
  const [channels, setChannels] = useState(DEFAULT_BOOKING_CHANNEL_OPTIONS);
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<TouristTaxCollectionResponse>(
      "/settings/tourist-tax-collection/defaults",
      { signal: controller.signal },
    )
      .then((value) => setChannels(value.channels ?? [
        ...DEFAULT_BOOKING_CHANNEL_OPTIONS,
        ...value.sources
          .filter((key) => !DEFAULT_BOOKING_CHANNEL_OPTIONS.some((channel) => channel.key === key))
          .map((key) => ({ key, label: defaultBookingChannelLabel(key), archived: false })),
      ]))
      .catch(() => {
        /* Keep the built-in origins available. */
      });
    return () => controller.abort();
  }, []);
  const label = (key: string) => channels.find((channel) => channel.key === key)?.label ??
    channels.find((channel) => bookingChannelMatchKey(channel.key) === bookingChannelMatchKey(key))?.label ??
    defaultBookingChannelLabel(key);
  const options = (current?: string, includeArchived = false): BookingChannelOption[] => {
    const available = channels.filter((channel) => includeArchived || !channel.archived || channel.key === current);
    if (!current || available.some((channel) => channel.key === current)) return available;
    return [...available, { key: current, label: label(current), archived: false }];
  };
  return { label, options };
}
