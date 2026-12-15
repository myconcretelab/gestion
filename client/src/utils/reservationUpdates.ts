import { apiFetch } from "./api";

export const RESERVATIONS_CHANGED_EVENT = "reservations:changed";

export const notifyReservationsChanged = () =>
  window.dispatchEvent(new Event(RESERVATIONS_CHANGED_EVENT));

export const verifyIcalReservation = (reservationId: string) =>
  apiFetch<{ commentaire: string | null }>(`/reservations/${encodeURIComponent(reservationId)}/ical-verification`, { method: "PATCH" });
