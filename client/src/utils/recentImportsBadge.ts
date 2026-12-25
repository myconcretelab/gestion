import { RECENT_IMPORTED_RESERVATION_ORIGINS, RECENT_IMPORTED_RESERVATION_WINDOW_MS } from "@contrats/shared";

export const RECENT_IMPORTS_CHANGED_EVENT = "recent-imports-changed";
export { RECENT_IMPORTED_RESERVATION_WINDOW_MS };
const recentImportOrigins = new Set<string>(RECENT_IMPORTED_RESERVATION_ORIGINS);

type RecentImportedReservationLike = {
  origin_system?: string | null;
  createdAt?: string | null;
  is_ical_change_duplicate?: boolean;
};

export const isRecentImportedReservation = (
  reservation: RecentImportedReservationLike | null | undefined,
  nowMs = Date.now()
) => {
  if (!reservation || reservation.is_ical_change_duplicate) return false;
  if (!recentImportOrigins.has(String(reservation.origin_system ?? "").trim().toLowerCase())) {
    return false;
  }

  const createdAtMs = reservation.createdAt ? new Date(reservation.createdAt).getTime() : Number.NaN;
  if (!Number.isFinite(createdAtMs)) return false;

  return createdAtMs >= nowMs - RECENT_IMPORTED_RESERVATION_WINDOW_MS && createdAtMs <= nowMs;
};

export const dispatchRecentImportsChanged = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(RECENT_IMPORTS_CHANGED_EVENT));
};
