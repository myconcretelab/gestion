import type { ReservationListFilter } from "@contrats/shared";
import type { Location } from "react-router-dom";

export const reservationsFilterHref = (filter: ReservationListFilter | null) =>
  filter ? `/reservations?filter=${filter}` : "/reservations";

export type ReservationDialogView = "stay" | "payments" | "invoice-split";
type ReservationDialogTarget = { reservationId: string; view?: ReservationDialogView };

export function reservationDialogLink(location: Location, { reservationId, view = "stay" }: ReservationDialogTarget) {
  const search = new URLSearchParams(location.search);
  search.set("reservation", reservationId);
  if (view === "stay") search.delete("reservationView");
  else search.set("reservationView", view);
  return {
    to: `${location.pathname}?${search}${location.hash}`,
    state: { reservationDialogBackground: location },
  };
}

export function getReservationDialogRoute(location: Location) {
  const search = new URLSearchParams(location.search);
  const legacy = location.pathname === "/reservations" && !search.has("reservation");
  const reservationId = search.get(legacy ? "focus" : "reservation")?.trim();
  if (!reservationId) return null;

  const requestedView = search.get("reservationView");
  let view: ReservationDialogView = "stay";
  if (requestedView === "invoice-split" || (legacy && search.get("invoices") === "1")) view = "invoice-split";
  else if (requestedView === "payments" || (legacy && search.get("payments") === "1")) view = "payments";
  for (const key of legacy ? ["focus", "payments", "invoices"] : ["reservation", "reservationView"]) search.delete(key);
  const hash = legacy && location.hash.startsWith("#reservation-") ? "" : location.hash;
  const savedBackground = (location.state as { reservationDialogBackground?: Location } | null)?.reservationDialogBackground;
  const background = !legacy && savedBackground?.pathname === location.pathname ? savedBackground : null;
  const remainingSearch = search.toString();
  return {
    reservationId,
    view,
    canGoBack: Boolean(background),
    background: background ?? { ...location, search: remainingSearch ? `?${remainingSearch}` : "", hash },
  };
}

export type ReservationsLocationPeriod = {
  year: number;
  month: number | 0;
};

export const getReservationsLocationPeriod = (
  search: string,
  fallbackYear: number,
): ReservationsLocationPeriod => {
  const params = new URLSearchParams(search);
  const requestedYear = Number.parseInt(params.get("year") ?? "", 10);
  const requestedMonth = Number.parseInt(params.get("month") ?? "", 10);

  return {
    year:
      Number.isFinite(requestedYear) && requestedYear > 0
        ? requestedYear
        : fallbackYear,
    month:
      Number.isFinite(requestedMonth) &&
      requestedMonth >= 0 &&
      requestedMonth <= 12
        ? requestedMonth
        : 0,
  };
};
