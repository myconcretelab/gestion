export const RECENT_IMPORTED_RESERVATION_WINDOW_MS = 24 * 60 * 60 * 1000;
export const RECENT_IMPORTED_RESERVATION_ORIGINS = ["ical", "pump", "booked"] as const;
export const ICAL_TO_VERIFY_MARKER = "[ICAL_TO_VERIFY]";

export type ReservationListFilter = "recent" | "needs-review" | "unassigned";

export function getReservationListFilter(filter: unknown, recentImports: unknown): ReservationListFilter | null {
  if (filter === "recent" || filter === "needs-review" || filter === "unassigned") return filter;
  return recentImports === "1" ? "recent" : null;
}

const isIcalToVerifyLine = (line: string) => line.trim() === ICAL_TO_VERIFY_MARKER;

export const hasIcalToVerifyMarker = (comment: string | null | undefined) =>
  (comment ?? "").split(/\r?\n/).some(isIcalToVerifyLine);

export const stripIcalToVerifyMarker = (comment: string | null | undefined) =>
  (comment ?? "").split(/\r?\n/).filter((line) => !isIcalToVerifyLine(line)).join("\n").trim();

export const buildCommentWithIcalToVerifyMarker = (comment: string | null | undefined, keepMarker: boolean) => {
  const cleaned = stripIcalToVerifyMarker(comment);
  return [keepMarker ? ICAL_TO_VERIFY_MARKER : "", cleaned].filter(Boolean).join("\n") || null;
};
