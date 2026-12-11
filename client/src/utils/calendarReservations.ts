import { apiFetch } from "./api";
import { monthParts, type MonthRange } from "./monthTimeline";
import { DEFAULT_PAYMENT_SOURCE_COLORS } from "./paymentColors";
import type { Gite, Reservation } from "./types";

export type CalendarGite = Pick<Gite, "id" | "nom" | "prefixe_contrat" | "ordre" | "linked_gite_ids">;

export type CalendarReservation = Pick<
  Reservation,
  | "id"
  | "gite_id"
  | "hote_nom"
  | "date_entree"
  | "date_sortie"
  | "nb_nuits"
  | "nb_adultes"
  | "prix_total"
  | "frais_optionnels_montant"
  | "frais_optionnels_declares"
  | "source_paiement"
> &
  Partial<
    Pick<
      Reservation,
      | "nb_enfants_2_17"
      | "booking_source"
      | "payment_tracking"
      | "options"
      | "telephone"
      | "commentaire"
      | "airbnb_url"
      | "linked_contract"
      | "energy_consumption_kwh"
      | "energy_cost_eur"
      | "energy_live_consumption_kwh"
      | "energy_live_cost_eur"
      | "energy_live_price_per_kwh"
      | "energy_live_recorded_at"
    >
  > & {
    has_linked_contract?: boolean;
    optionExpiresAt?: string;
  };

type CalendarPrimaryPayload = {
  year: number;
  gites: CalendarGite[];
  reservations: CalendarReservation[];
  source_colors: Record<string, string>;
  booking_options?: Array<Pick<CalendarReservation, "id" | "gite_id" | "hote_nom" | "date_entree" | "date_sortie" | "nb_nuits" | "nb_adultes" | "options"> & {
    hold_expires_at: string;
  }>;
};

export async function fetchCalendarReservations(batch: MonthRange, signal: AbortSignal) {
  const { year, month } = monthParts(batch.first);
  const months = batch.last - batch.first + 1;
  const payload = await apiFetch<CalendarPrimaryPayload>(
    `/reservations/calendar?year=${year}&startMonth=${month}&months=${months}`,
    { signal },
  );
  const options: CalendarReservation[] = (payload.booking_options ?? [])
    .filter((option) => Date.parse(option.hold_expires_at) > Date.now())
    .map((option) => ({
      ...option,
      id: "option:" + option.id,
      optionExpiresAt: option.hold_expires_at,
      prix_total: 0,
      frais_optionnels_montant: 0,
      frais_optionnels_declares: false,
      source_paiement: null,
    }));
  return {
    gites: payload.gites,
    reservations: [...payload.reservations, ...options],
    sourceColors: payload.source_colors ?? DEFAULT_PAYMENT_SOURCE_COLORS,
  };
}
