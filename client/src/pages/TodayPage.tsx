import { useBookingSourceOptions } from "../utils/bookingSourceOptions";
import HelpPopover from "./shared/HelpPopover";
import helpDocumentation from "./shared/helpDocumentation";
import { getBookingSource, type ReservationPaymentTracking } from "@contrats/shared";
import { reservationPaymentChanged } from "./shared/ReservationPaymentsEditor";
import TodayReservationClickSetting from "./shared/TodayReservationClickSetting";
import TodayReservationDetailsDrawer from "./shared/TodayReservationDetailsDrawer";
import TodayIntervenantHours from "./shared/TodayIntervenantHours";
import MobileReservationInfoDrawer from "./shared/MobileReservationInfoDrawer";
import GiteTasksDrawer, { type GiteTaskSummary } from "./shared/GiteTasksDrawer";
import ReservationDetailsDrawer from "./shared/ReservationDetailsDrawer";
import TodayActionBar, { type TodayAction } from "./TodayActionBar";
import { getNextReservationMovement, getParisMovementClock } from "../utils/nextReservationMovement";
import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { OccupationGaugeDial } from "./statistics/components/OccupationGauge";
import MobileReservationActionsBar from "./shared/MobileReservationActionsBar";
import ReservationOptionBadges from "./shared/ReservationOptionBadges";
import { apiFetch, isApiError } from "../utils/api";
import { dispatchAppNotice } from "../utils/appNotices";
import { formatEuro } from "../utils/format";
import { getGiteColor } from "../utils/giteColors";
import {
  DEFAULT_PAYMENT_SOURCE_COLORS,
  buildPaymentColorMap,
  getPaymentColorFromMap,
  getPaymentTextColorFromMap,
} from "../utils/paymentColors";
import { buildSmsHref, buildTelephoneHref } from "../utils/sms";
import { getReservationOptionBadges, type ReservationOptionBadge } from "../utils/reservationOptionBadges";
import { buildMobileReservationEditorHref } from "./shared/mobileReservationEditor";
import type { Gite, Reservation } from "../utils/types";
import type { AppUser } from "../utils/auth";
import { isCleaningReadinessLate, isCleaningReadinessVisible } from "./cleaningTaskStatus";
import {
  DEFAULT_TODAY_WIDGET_PREFERENCES,
  TODAY_WIDGET_CATALOG,
  getNextTrashCollectionOccurrence,
  getTrashCollectionColor,
  moveTodayWidget,
  readTodayWidgetPreferences,
  writeTodayWidgetPreferences,
  type TodayWidgetId,
  type TodayWidgetPreferences,
  type TodayWidgetWidth,
} from "../utils/todayWidgets";

const DAY_MS = 24 * 60 * 60 * 1000;
const TOTAL_DAY_COUNT = 14;
const MOBILE_RESERVATION_BREAKPOINT = 760;
const TODAY_RETURN_HREF = "/aujourdhui";

type TodayPrimaryOverviewPayload = {
  today: string;
  days: number;
  notification_days: number;
  gites: Gite[];
  reservations: Reservation[];
  source_colors: Record<string, string>;
  revenue_averages?: TodayRevenueAverageMetric[];
  cleaning_assignees?: Array<{ id: string; name: string }>;
  task_summaries_by_gite?: Record<string, { short_open: number; long_open: number }>;
  cleaning_readiness: GiteCleaningReadiness[];
};

type GiteCleaningReadiness = {
  gite_id: string;
  gite_name: string;
  gite_prefix: string;
  gite_order: number;
  departure_reservation_id: string;
  departure_date: string;
  next_arrival_reservation_id: string | null;
  next_arrival_date: string | null;
  departure_has_cleaning_option: boolean;
  checked_at: string | null;
  checked_by_user_id?: string | null;
  checked_by_name?: string | null;
  task_id?: string | null;
  task_status?: string | null;
  task_starts_at?: string | null;
  assignee_id?: string | null;
  assignee_name?: string | null;
  due_at?: string | null;
  next_arrival_at?: string | null;
  notification_warning?: string | null;
};

type TodayRevenueAverageMetric = {
  id: "current_month" | "next_month" | "previous_month" | "last_24_months";
  label: string;
  month_count: number;
  gross_revenue: number;
  gite_expenses: number;
  personal_recurring_expenses: number;
  personal_occasional_expenses: number;
  expenses: number;
  net_average_monthly_revenue: number;
  comparison?: {
    reference_label: string;
    reference_net_revenue: number;
    difference: number;
    prorated: boolean;
    elapsed_days: number | null;
    days_in_month: number | null;
  };
  expense_details?: Array<{
    gite_id: string;
    gite_name: string;
    monthly_expenses: number;
    period_expenses: number;
  }>;
  personal_expense_details?: Array<{
    id: string;
    kind: "recurring" | "occasional";
    label: string;
    category_name: string;
    manager_name: string;
    status: "paid" | "planned" | null;
    period_expenses: number;
  }>;
};

type TodayDeferredReservationEnergy = Pick<
  Reservation,
  "energy_live_consumption_kwh" | "energy_live_cost_eur" | "energy_live_price_per_kwh" | "energy_live_recorded_at"
>;

type TodayDeferredOverviewPayload = {
  days: number;
  notification_days: number;
  unassigned_count: number;
  new_reservations: TodayNewReservationNotification[];
  ical_conflicts: TodayIcalConflict[];
  live_energy_by_reservation_id: Record<string, TodayDeferredReservationEnergy>;
};

type TodayNewReservationNotification = {
  id: string;
  gite_id: string | null;
  gite_nom: string;
  hote_nom: string;
  date_entree: string;
  date_sortie: string;
  nb_nuits: number;
  prix_total: number;
  source_paiement: string | null;
  created_at: string;
};

type TodayIcalConflictSnapshot = {
  reservation_id: string;
  gite_id: string | null;
  gite_nom: string | null;
  hote_nom: string | null;
  date_entree: string;
  date_sortie: string;
  source_paiement: string | null;
  airbnb_url: string | null;
  commentaire: string | null;
  origin_system: string | null;
  origin_reference: string | null;
  source_type?: string | null;
  final_source?: string | null;
  summary?: string | null;
  description?: string | null;
};

type TodayIcalConflictReservation = {
  id: string;
  gite_id: string | null;
  hote_nom: string;
  date_entree: string;
  date_sortie: string;
  source_paiement: string | null;
  commentaire: string | null;
  airbnb_url: string | null;
  origin_system: string | null;
  origin_reference: string | null;
  gite?: Pick<Gite, "id" | "nom" | "prefixe_contrat" | "ordre"> | null;
};

type TodayIcalConflict = {
  id: string;
  type: "deleted" | "modified";
  status: "open" | "resolved";
  fingerprint: string;
  reservation_id: string;
  gite_id: string | null;
  detected_at: string;
  updated_at: string;
  resolved_at: string | null;
  resolution_action: "keep_reservation" | "apply_ical" | "delete_reservation" | null;
  reservation_snapshot: TodayIcalConflictSnapshot;
  incoming_snapshot: TodayIcalConflictSnapshot | null;
  reservation: TodayIcalConflictReservation | null;
};

type TodayEventType = "arrival" | "depart" | "both";

type TodayEvent = {
  id: string;
  type: TodayEventType;
  dateIso: string;
  giteId: string;
  giteName: string;
  gitePrefix: string;
  source: string | null;
  arrivalReservation: Reservation | null;
  departureReservation: Reservation | null;
  primaryReservation: Reservation;
};

type TimelineStay = {
  id: string;
  startRatio: number;
  endRatio: number;
  color: string;
};

type TimelineMarker = {
  id: string;
  ratio: number;
  event: TodayEvent;
};

type TimelineRow = {
  gite: Gite;
  stays: TimelineStay[];
  markers: TimelineMarker[];
  blockedDateIsos: Set<string>;
};

type TodayNotificationItem =
  | {
      id: string;
      kind: "reservation";
      at: string;
      reservation: TodayNewReservationNotification;
    }
  | {
      id: string;
      kind: "ical_conflict";
      at: string;
      conflict: TodayIcalConflict;
    };

type TodayMobileActionState =
  | {
      mode: "actions";
      reservationId: string;
      cleaningCheckOccurrence: "arrival" | "departure";
    }
  | {
      mode: "rotation-choice";
      eventId: string;
    }
  | null;

const getMatchesMediaQuery = (query: string) =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false;

const subscribeToMediaQueryChange = (mediaQuery: MediaQueryList, listener: (event: MediaQueryListEvent) => void) => {
  const mediaQueryWithLegacyApi = mediaQuery as MediaQueryList & {
    addListener?: (callback: (event: MediaQueryListEvent) => void) => void;
    removeListener?: (callback: (event: MediaQueryListEvent) => void) => void;
  };

  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", listener);
    return () => mediaQuery.removeEventListener("change", listener);
  }

  mediaQueryWithLegacyApi.addListener?.(listener);
  return () => mediaQueryWithLegacyApi.removeListener?.(listener);
};

const parseIsoDate = (value: string) => {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
};

const toIsoDate = (value: Date) => value.toISOString().slice(0, 10);
const addUtcDays = (value: Date, days: number) => new Date(value.getTime() + days * DAY_MS);
const diffUtcDays = (left: Date, right: Date) => Math.round((left.getTime() - right.getTime()) / DAY_MS);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const formatDateTimeFr = (value: string) => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("fr-FR", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatLongDate = (value: string) =>
  parseIsoDate(value).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

const getLocalDateUtcStamp = (value: Date) => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());

const capitalizeFirstLetter = (value: string) => (value ? `${value.slice(0, 1).toUpperCase()}${value.slice(1)}` : value);

const formatTrashPickupDateLabel = (value: Date) =>
  capitalizeFirstLetter(
    value.toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
    })
  );

const getTrashPickupRelativeLabel = (now: Date, pickupDate: Date) => {
  const diffDays = Math.round((getLocalDateUtcStamp(pickupDate) - getLocalDateUtcStamp(now)) / DAY_MS);
  if (diffDays <= 0) return "Aujourd'hui";
  if (diffDays === 1) return "Demain";
  return formatTrashPickupDateLabel(pickupDate);
};

const getReservationGuestName = (reservation: Reservation | null | undefined) =>
  String(reservation?.hote_nom ?? "").trim() || "Réservation";

const getReservationPhone = (reservation: Reservation | null | undefined) => String(reservation?.telephone ?? "").trim();
const getReservationComment = (reservation: Reservation | null | undefined) => String(reservation?.commentaire ?? "").trim();
const getReservationAirbnbUrl = (reservation: Reservation | null | undefined) => reservation?.airbnb_url ?? null;
const getEventDateLabel = (value: string) =>
  parseIsoDate(value).toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

const getIcalConflictTypeLabel = (type: TodayIcalConflict["type"]) =>
  type === "modified" ? "Modification détectée" : "Suppression détectée";

const getIcalConflictIntro = (conflict: TodayIcalConflict) =>
  conflict.type === "modified"
    ? "La réservation existe encore dans le flux iCal, mais ses informations ont changé. Rien n'a été appliqué automatiquement."
    : "La réservation a disparu du flux iCal.";

const getConflictCurrentSnapshot = (conflict: TodayIcalConflict): TodayIcalConflictSnapshot => ({
  reservation_id: conflict.reservation?.id ?? conflict.reservation_snapshot.reservation_id,
  gite_id: conflict.reservation?.gite_id ?? conflict.reservation_snapshot.gite_id,
  gite_nom: conflict.reservation?.gite?.nom ?? conflict.reservation_snapshot.gite_nom,
  hote_nom: conflict.reservation?.hote_nom ?? conflict.reservation_snapshot.hote_nom,
  date_entree: conflict.reservation?.date_entree?.slice(0, 10) ?? conflict.reservation_snapshot.date_entree,
  date_sortie: conflict.reservation?.date_sortie?.slice(0, 10) ?? conflict.reservation_snapshot.date_sortie,
  source_paiement: conflict.reservation?.source_paiement ?? conflict.reservation_snapshot.source_paiement,
  airbnb_url: conflict.reservation?.airbnb_url ?? conflict.reservation_snapshot.airbnb_url,
  commentaire: conflict.reservation?.commentaire ?? conflict.reservation_snapshot.commentaire,
  origin_system: conflict.reservation?.origin_system ?? conflict.reservation_snapshot.origin_system,
  origin_reference: conflict.reservation?.origin_reference ?? conflict.reservation_snapshot.origin_reference,
  source_type: conflict.reservation_snapshot.source_type,
  final_source: conflict.reservation_snapshot.final_source,
  summary: conflict.reservation_snapshot.summary,
  description: conflict.reservation_snapshot.description,
});

const getIcalConflictDiffLabels = (conflict: TodayIcalConflict) => {
  if (conflict.type === "deleted" || !conflict.incoming_snapshot) {
    return ["Absent du flux"];
  }

  const current = getConflictCurrentSnapshot(conflict);
  const next = conflict.incoming_snapshot;
  const labels: string[] = [];
  if (current.date_entree !== next.date_entree || current.date_sortie !== next.date_sortie) labels.push("Dates");
  if ((current.hote_nom ?? "") !== (next.hote_nom ?? "")) labels.push("Nom");
  if ((current.source_paiement ?? "") !== (next.final_source ?? next.source_paiement ?? "")) labels.push("Source");
  if ((current.airbnb_url ?? "") !== (next.airbnb_url ?? "")) labels.push("Lien Airbnb");
  return labels.length > 0 ? labels : ["Métadonnées"];
};

const buildConflictReservationHref = (conflict: TodayIcalConflict) => {
  const current = getConflictCurrentSnapshot(conflict);
  const giteId = current.gite_id;
  if (!giteId) return "/reservations";
  const startDate = parseIsoDate(current.date_entree);
  const params = new URLSearchParams();
  params.set("focus", conflict.reservation_id);
  params.set("year", String(startDate.getUTCFullYear()));
  params.set("tab", giteId);
  return `/reservations?${params.toString()}#reservation-${conflict.reservation_id}`;
};

const mixHexColors = (baseHex: string, targetHex: string, weight: number) => {
  const parse = (value: string) => {
    const normalized = value.replace("#", "").trim();
    if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return null;
    return {
      r: Number.parseInt(normalized.slice(0, 2), 16),
      g: Number.parseInt(normalized.slice(2, 4), 16),
      b: Number.parseInt(normalized.slice(4, 6), 16),
    };
  };

  const base = parse(baseHex);
  const target = parse(targetHex);
  if (!base || !target) return baseHex;

  const ratio = clamp(weight, 0, 1);
  const mixChannel = (left: number, right: number) => Math.round(left * (1 - ratio) + right * ratio);
  const toHex = (value: number) => value.toString(16).padStart(2, "0");

  return `#${toHex(mixChannel(base.r, target.r))}${toHex(mixChannel(base.g, target.g))}${toHex(mixChannel(base.b, target.b))}`;
};

const getTrashTextColor = (background: string) => {
  const normalized = background.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return "#111827";
  const red = Number.parseInt(normalized.slice(0, 2), 16);
  const green = Number.parseInt(normalized.slice(2, 4), 16);
  const blue = Number.parseInt(normalized.slice(4, 6), 16);
  const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
  return luminance > 0.62 ? mixHexColors(background, "#111827", 0.64) : mixHexColors(background, "#ffffff", 0.48);
};

const buildTodayEvents = (reservations: Reservation[], todayIso: string, lastVisibleIso: string) => {
  const grouped = new Map<
    string,
    {
      giteId: string;
      dateIso: string;
      arrivals: Reservation[];
      departures: Reservation[];
    }
  >();

  const register = (giteId: string, dateIso: string, type: "arrivals" | "departures", reservation: Reservation) => {
    if (dateIso < todayIso || dateIso > lastVisibleIso) return;
    const key = `${giteId}:${dateIso}`;
    const entry = grouped.get(key) ?? { giteId, dateIso, arrivals: [], departures: [] };
    entry[type].push(reservation);
    grouped.set(key, entry);
  };

  reservations.forEach((reservation) => {
    if (!reservation.gite_id || !reservation.gite) return;
    register(reservation.gite_id, reservation.date_entree.slice(0, 10), "arrivals", reservation);
    register(reservation.gite_id, reservation.date_sortie.slice(0, 10), "departures", reservation);
  });

  return [...grouped.values()]
    .map((entry): TodayEvent | null => {
      const arrivalReservation = entry.arrivals[0] ?? null;
      const departureReservation = entry.departures[0] ?? null;
      const primaryReservation = arrivalReservation ?? departureReservation;
      if (!primaryReservation?.gite_id || !primaryReservation.gite) return null;

      const type: TodayEventType =
        entry.arrivals.length > 0 && entry.departures.length > 0
          ? "both"
          : entry.arrivals.length > 0
            ? "arrival"
            : "depart";

      return {
        id: `${primaryReservation.gite_id}:${entry.dateIso}:${type}`,
        type,
        dateIso: entry.dateIso,
        giteId: primaryReservation.gite_id,
        giteName: primaryReservation.gite.nom,
        gitePrefix: primaryReservation.gite.prefixe_contrat,
        source: getBookingSource(arrivalReservation || departureReservation || primaryReservation),
        arrivalReservation,
        departureReservation,
        primaryReservation,
      } satisfies TodayEvent;
    })
    .filter((value): value is TodayEvent => Boolean(value))
    .sort((left, right) => {
      const leftDate = parseIsoDate(left.dateIso).getTime();
      const rightDate = parseIsoDate(right.dateIso).getTime();
      if (leftDate !== rightDate) return leftDate - rightDate;
      return left.giteName.localeCompare(right.giteName, "fr", { sensitivity: "base" });
    });
};

const getMarkerVariantLabel = (type: TodayEventType) => {
  if (type === "arrival") return "Arrivée";
  if (type === "depart") return "Départ";
  return "Rotation";
};

const getEventSummaryLabel = (event: TodayEvent) => {
  if (event.type === "arrival") return getReservationGuestName(event.arrivalReservation);
  if (event.type === "depart") return getReservationGuestName(event.departureReservation);
  return "Départ + arrivée";
};

const getEventOptionBadges = (event: TodayEvent): ReservationOptionBadge[] => {
  const arrivalBadges = getReservationOptionBadges(event.arrivalReservation?.options);
  const departureBadges = getReservationOptionBadges(event.departureReservation?.options);

  if (event.type === "arrival") return arrivalBadges;
  if (event.type === "depart") return departureBadges;

  return [
    ...arrivalBadges,
    ...departureBadges.map((badge) => ({ ...badge, muted: true })),
  ];
};

const getEventCleaningCheckedAt = (
  event: TodayEvent,
  readinessByArrivalId: Map<string, GiteCleaningReadiness>,
) => {
  const arrivalReservation = event.arrivalReservation;
  if (!arrivalReservation) return null;
  return readinessByArrivalId.get(arrivalReservation.id)?.checked_at ?? null;
};

const buildReservationFocusHref = (event: TodayEvent) => {
  const reservationStartDate = parseIsoDate(event.primaryReservation.date_entree);
  const params = new URLSearchParams();
  params.set("focus", event.primaryReservation.id);
  params.set("year", String(reservationStartDate.getUTCFullYear()));
  params.set("tab", event.giteId);
  return `/reservations?${params.toString()}#reservation-${event.primaryReservation.id}`;
};

const buildReservationHref = (reservationId: string, giteId: string | null | undefined, startDateIso: string) => {
  if (!giteId) return "/reservations";
  const reservationStartDate = parseIsoDate(startDateIso);
  const params = new URLSearchParams();
  params.set("focus", reservationId);
  params.set("year", String(reservationStartDate.getUTCFullYear()));
  params.set("tab", giteId);
  return `/reservations?${params.toString()}#reservation-${reservationId}`;
};

const formatNotificationDayLabel = (dayCount: number) => `${dayCount} jour${dayCount > 1 ? "s" : ""}`;

const buildReservationCreateHref = (giteId: string, dateIso: string) => {
  const date = parseIsoDate(dateIso);
  const params = new URLSearchParams();
  params.set("create", "1");
  params.set("entry", dateIso);
  params.set("exit", toIsoDate(addUtcDays(date, 1)));
  params.set("year", String(date.getUTCFullYear()));
  params.set("month", String(date.getUTCMonth() + 1));
  params.set("tab", giteId);
  return `/reservations?${params.toString()}`;
};

const buildMobileReservationCreateHref = (giteId: string, dateIso: string) => {
  const date = parseIsoDate(dateIso);
  return buildMobileReservationEditorHref({
    mode: "create",
    origin: "today",
    backHref: TODAY_RETURN_HREF,
    giteId,
    entry: dateIso,
    exit: toIsoDate(addUtcDays(date, 1)),
  });
};

const buildMobileReservationEditHref = (reservationId: string) =>
  buildMobileReservationEditorHref({
    mode: "edit",
    origin: "today",
    backHref: TODAY_RETURN_HREF,
    reservationId,
  });

const getTimelinePercent = (dayIndex: number, totalDays: number) => {
  if (totalDays <= 1) return 0;
  return (dayIndex / (totalDays - 1)) * 100;
};

const getTimelineRatio = (dayIndex: number, totalDays: number) => {
  if (totalDays <= 1) return 0;
  return dayIndex / (totalDays - 1);
};

const PhoneIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M6.9 3.2c.4-.4 1-.5 1.5-.3l2.4 1c.7.3 1 .9.9 1.6l-.4 2.5c0 .3.1.6.3.8l3 3c.2.2.5.3.8.3l2.5-.4c.7-.1 1.4.2 1.6.9l1 2.4c.2.5.1 1.1-.3 1.5l-1.7 1.7c-.6.6-1.5.9-2.3.7-2.7-.6-5.3-2.1-7.6-4.3-2.2-2.2-3.7-4.8-4.3-7.6-.2-.8.1-1.7.7-2.3Z" />
  </svg>
);

const SmsIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7A2.5 2.5 0 0 1 17.5 16H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5Z" />
  </svg>
);

const TrashIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M8 6h8" />
    <path d="M9 6V4.8c0-.4.3-.8.8-.8h4.4c.5 0 .8.4.8.8V6" />
    <path d="M6.8 6h10.4l-.7 11.4c0 .9-.8 1.6-1.7 1.6H9.2c-.9 0-1.6-.7-1.7-1.6Z" />
    <path d="M10 10.2v5.6" />
    <path d="M14 10.2v5.6" />
  </svg>
);

const ArrowArrivalIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 19V6" />
    <path d="m6.5 11.5 5.5-5.5 5.5 5.5" />
  </svg>
);

const ArrowDepartureIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 5v13" />
    <path d="m17.5 12.5-5.5 5.5-5.5-5.5" />
  </svg>
);

const ArrowSwapIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 5v14" />
    <path d="m7.5 9.5 4.5-4.5 4.5 4.5" />
    <path d="m16.5 14.5-4.5 4.5-4.5-4.5" />
  </svg>
);

const getEventIcon = (type: TodayEventType) => {
  if (type === "arrival") return <ArrowArrivalIcon />;
  if (type === "depart") return <ArrowDepartureIcon />;
  return <ArrowSwapIcon />;
};

const getRevenueAverageIcon = (id: TodayRevenueAverageMetric["id"]) => {
  if (id === "current_month") return "●";
  if (id === "next_month") return "◑";
  if (id === "previous_month") return "◐";
  return "↔";
};

const RevenueTrendIcon = ({ direction }: { direction: "up" | "down" | "flat" }) => (
  <svg viewBox="0 0 18 12" aria-hidden="true" focusable="false">
    {direction === "up" ? (
      <>
        <path d="M2 10 7 6.5l3 2L16 2" />
        <path d="M12.5 2H16v3.5" />
      </>
    ) : direction === "down" ? (
      <>
        <path d="m2 2 5 3.5 3-2L16 10" />
        <path d="M12.5 10H16V6.5" />
      </>
    ) : (
      <path d="M2 6h14" />
    )}
  </svg>
);

const WidgetSettingsIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 3.5v2" />
    <path d="M12 18.5v2" />
    <path d="m5.99 5.99 1.42 1.42" />
    <path d="m16.59 16.59 1.42 1.42" />
    <path d="M3.5 12h2" />
    <path d="M18.5 12h2" />
    <path d="m5.99 18.01 1.42-1.42" />
    <path d="m16.59 7.41 1.42-1.42" />
    <circle cx="12" cy="12" r="3.25" />
  </svg>
);

const TodayPage = ({ currentUser, actionBarHost, tasksEnabled }: {
  currentUser?: AppUser | null;
  actionBarHost: HTMLDivElement | null;
  tasksEnabled: boolean;
}) => {
  const bookingSources = useBookingSourceOptions();
  const navigate = useNavigate();
  const [widgetPreferences, setWidgetPreferences] = useState<TodayWidgetPreferences>(() =>
    readTodayWidgetPreferences(currentUser?.id)
  );
  const [primaryOverview, setPrimaryOverview] = useState<TodayPrimaryOverviewPayload | null>(null);
  const [deferredOverview, setDeferredOverview] = useState<TodayDeferredOverviewPayload | null>(null);
  const [notificationDayCount, setNotificationDayCount] = useState(() => widgetPreferences.options.notificationArchive.dayCount);
  const [notificationSliderValue, setNotificationSliderValue] = useState(() => widgetPreferences.options.notificationArchive.dayCount);
  const [desktopActionEvent, setDesktopActionEvent] = useState<TodayEvent | null>(null);
  const [mobileActionState, setMobileActionState] = useState<TodayMobileActionState>(null);
  const [mobilePaymentDetails, setMobilePaymentDetails] = useState<{
    id: string; reservation?: Reservation; error?: string;
  } | null>(null);
  const [sourcePickerReservationId, setSourcePickerReservationId] = useState<string | null>(null);
  const [sourceUpdating, setSourceUpdating] = useState(false);
  const [sourceUpdateError, setSourceUpdateError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [deferredLoading, setDeferredLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolvingConflictId, setResolvingConflictId] = useState<string | null>(null);
  const [icalConflictErrors, setIcalConflictErrors] = useState<Record<string, string>>({});
  const [openRevenueMetricId, setOpenRevenueMetricId] = useState<TodayRevenueAverageMetric["id"] | null>(null);
  const [trashNow, setTrashNow] = useState(() => new Date());
  const [cleaningReadinessBusyId, setCleaningReadinessBusyId] = useState<string | null>(null);
  const [cleaningReadinessUndo, setCleaningReadinessUndo] = useState<GiteCleaningReadiness | null>(null);
  const [cleaningPerformerPrompt, setCleaningPerformerPrompt] = useState<{
    item: GiteCleaningReadiness;
    selectedUserId: string;
  } | null>(null);
  const [taskDrawerGite, setTaskDrawerGite] = useState<{ id: string; name: string; reservationId?: string } | null>(null);
  const [selectedCleaningGiteId, setSelectedCleaningGiteId] = useState<string | null>(null);
  const [widgetManagerOpen, setWidgetManagerOpen] = useState(false);
  const [widgetManagerFocusId, setWidgetManagerFocusId] = useState<TodayWidgetId | null>(null);
  const primaryRequestIdRef = useRef(0);
  const deferredRequestIdRef = useRef(0);
  const [usesViewportScroll, setUsesViewportScroll] = useState(() =>
    getMatchesMediaQuery(`(max-width: ${MOBILE_RESERVATION_BREAKPOINT}px)`)
  );

  const buildOverviewQuery = (notificationDays: number) =>
    `/today/overview?days=${TOTAL_DAY_COUNT}&notification_days=${notificationDays}`;

  const updateWidgetPreferences = (
    update: TodayWidgetPreferences | ((current: TodayWidgetPreferences) => TodayWidgetPreferences)
  ) => {
    setWidgetPreferences((current) => {
      const next = typeof update === "function" ? update(current) : update;
      writeTodayWidgetPreferences(currentUser?.id, next);
      return next;
    });
  };

  const openWidgetManager = (widgetId?: TodayWidgetId) => {
    setWidgetManagerFocusId(widgetId ?? null);
    setWidgetManagerOpen(true);
  };

  const setWidgetEnabled = (widgetId: TodayWidgetId, enabled: boolean) => {
    updateWidgetPreferences((current) => ({
      ...current,
      widgets: {
        ...current.widgets,
        [widgetId]: { ...current.widgets[widgetId], enabled },
      },
    }));
  };

  const setWidgetWidth = (widgetId: TodayWidgetId, width: TodayWidgetWidth) => {
    updateWidgetPreferences((current) => ({
      ...current,
      widgets: {
        ...current.widgets,
        [widgetId]: { ...current.widgets[widgetId], width },
      },
    }));
  };

  const updateGiteTaskSummary = (giteId: string, summary: GiteTaskSummary) => {
    setPrimaryOverview((current) => current ? {
      ...current,
      task_summaries_by_gite: {
        ...current.task_summaries_by_gite,
        [giteId]: { short_open: summary.open_short, long_open: summary.open_long },
      },
    } : current);
  };

  const loadDeferredData = async (options?: { notificationDays?: number }) => {
    const nextNotificationDays = options?.notificationDays ?? notificationDayCount;
    const requestId = ++deferredRequestIdRef.current;
    setDeferredLoading(true);

    try {
      const payload = await apiFetch<TodayDeferredOverviewPayload>(
        `${buildOverviewQuery(nextNotificationDays).replace("/today/overview", "/today/overview/deferred")}`
      );
      if (requestId !== deferredRequestIdRef.current) return;
      setDeferredOverview(payload);
      setNotificationDayCount((current) => (current === payload.notification_days ? current : payload.notification_days));
    } catch (err: any) {
      if (requestId !== deferredRequestIdRef.current) return;
      setError(err.message ?? "Impossible de charger les données complémentaires de la page Aujourd'hui.");
    } finally {
      if (requestId === deferredRequestIdRef.current) {
        setDeferredLoading(false);
      }
    }
  };

  const loadData = async (options?: { preserveContent?: boolean; notificationDays?: number }) => {
    const shouldShowLoader = !options?.preserveContent || !primaryOverview;
    const nextNotificationDays = options?.notificationDays ?? notificationDayCount;
    const requestId = ++primaryRequestIdRef.current;
    if (shouldShowLoader) {
      setLoading(true);
    }

    try {
      setError(null);
      const payload = await apiFetch<TodayPrimaryOverviewPayload>(
        `${buildOverviewQuery(nextNotificationDays).replace("/today/overview", "/today/overview/primary")}`
      );
      if (requestId !== primaryRequestIdRef.current) return;
      setPrimaryOverview(payload);
      setNotificationDayCount((current) => (current === payload.notification_days ? current : payload.notification_days));
    } catch (err: any) {
      if (requestId !== primaryRequestIdRef.current) return;
      setError(err.message ?? "Impossible de charger la page Aujourd'hui.");
      return;
    } finally {
      if (shouldShowLoader && requestId === primaryRequestIdRef.current) {
        setLoading(false);
      }
    }

    if (requestId !== primaryRequestIdRef.current) return;
    void loadDeferredData({ notificationDays: nextNotificationDays });
  };

  useEffect(() => {
    void loadData();
  }, []);

  useEffect(() => {
    const preferences = readTodayWidgetPreferences(currentUser?.id);
    setWidgetPreferences(preferences);
    setNotificationDayCount(preferences.options.notificationArchive.dayCount);
    setNotificationSliderValue(preferences.options.notificationArchive.dayCount);
  }, [currentUser?.id]);

  useEffect(() => {
    if (!widgetManagerOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setWidgetManagerOpen(false);
    };
    const focusFrame = window.requestAnimationFrame(() => {
      if (!widgetManagerFocusId) return;
      const target = document.querySelector<HTMLElement>(`[data-widget-settings-id="${widgetManagerFocusId}"]`);
      target?.scrollIntoView({ block: "nearest" });
      target?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    });
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [widgetManagerFocusId, widgetManagerOpen]);

  useEffect(() => {
    setNotificationSliderValue((current) => (current === notificationDayCount ? current : notificationDayCount));
  }, [notificationDayCount]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia(`(max-width: ${MOBILE_RESERVATION_BREAKPOINT}px)`);
    const updateScrollMode = (matches: boolean) => {
      setUsesViewportScroll((current) => (current === matches ? current : matches));
      if (matches) setDesktopActionEvent(null);
    };

    updateScrollMode(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      updateScrollMode(event.matches);
    };

    return subscribeToMediaQueryChange(mediaQuery, handleChange);
  }, []);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setTrashNow(new Date());
    }, 30_000);

    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    if (!openRevenueMetricId) return;
    const closePopover = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".today-revenue-mini__explainer")) return;
      setOpenRevenueMetricId(null);
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    };
    document.addEventListener("pointerdown", closePopover);
    return () => document.removeEventListener("pointerdown", closePopover);
  }, [openRevenueMetricId]);

  const todayIso = primaryOverview?.today ?? toIsoDate(new Date());
  const totalDays = primaryOverview?.days ?? TOTAL_DAY_COUNT;
  const todayDate = useMemo(() => parseIsoDate(todayIso), [todayIso]);
  const tomorrowIso = useMemo(() => toIsoDate(addUtcDays(todayDate, 1)), [todayDate]);
  const lastVisibleDate = useMemo(() => addUtcDays(todayDate, totalDays - 1), [todayDate, totalDays]);
  const lastVisibleIso = useMemo(() => toIsoDate(lastVisibleDate), [lastVisibleDate]);

  const gites = primaryOverview?.gites ?? [];
  const revenueAverages = primaryOverview?.revenue_averages ?? [];
  const visibleRevenueAverages = revenueAverages.filter((metric) =>
    widgetPreferences.options.revenue.visibleMetrics.includes(metric.id)
  );
  const formatWidgetRevenueAmount = (value: number) =>
    formatEuro(widgetPreferences.options.revenue.roundAmounts ? Math.round(value) : value);
  const reservations = useMemo(
    () =>
      (primaryOverview?.reservations ?? []).map((reservation) => ({
        ...reservation,
        ...(deferredOverview?.live_energy_by_reservation_id?.[reservation.id] ?? {}),
      })),
    [deferredOverview?.live_energy_by_reservation_id, primaryOverview?.reservations]
  );
  const cleaningReadiness = primaryOverview?.cleaning_readiness ?? [];
  const pendingCleaningReadiness = useMemo(
    () => cleaningReadiness
      .filter((item) => !item.checked_at && isCleaningReadinessVisible(item, trashNow))
      .sort((left, right) => {
        const leftUrgent = left.next_arrival_date === todayIso ? 0 : 1;
        const rightUrgent = right.next_arrival_date === todayIso ? 0 : 1;
        if (leftUrgent !== rightUrgent) return leftUrgent - rightUrgent;
        if (leftUrgent === 0) {
          const leftDeadline = left.due_at ?? left.next_arrival_at;
          const rightDeadline = right.due_at ?? right.next_arrival_at;
          const leftTime = leftDeadline ? Date.parse(leftDeadline) : Infinity;
          const rightTime = rightDeadline ? Date.parse(rightDeadline) : Infinity;
          return leftTime - rightTime || left.gite_order - right.gite_order;
        }
        return left.gite_order - right.gite_order;
      }),
    [cleaningReadiness, todayIso, trashNow]
  );
  const selectedCleaningReadiness = pendingCleaningReadiness.find((item) => item.gite_id === selectedCleaningGiteId) ?? null;
  const selectedCleaningAvailable = !selectedCleaningReadiness?.task_starts_at
    || new Date(selectedCleaningReadiness.task_starts_at) <= trashNow;
  const canManageCleaningReadiness = !currentUser || currentUser.permissions.isOwner
    || (currentUser.status !== "worker" && currentUser.permissions.canWrite);
  const usesDirectCleaningValidation = Boolean(currentUser?.directCleaningValidation && canManageCleaningReadiness);
  const cleaningReadinessByArrivalId = useMemo(
    () => new Map(
      cleaningReadiness
        .filter((item) => item.next_arrival_reservation_id)
        .map((item) => [item.next_arrival_reservation_id as string, item])
    ),
    [cleaningReadiness]
  );
  const unassignedCount = deferredOverview?.unassigned_count ?? 0;
  const newReservations = deferredOverview?.new_reservations ?? [];
  const icalConflicts = deferredOverview?.ical_conflicts ?? [];
  const visibleNewReservations = widgetPreferences.options.notificationArchive.showReservations ? newReservations : [];
  const visibleIcalConflicts = widgetPreferences.options.notificationArchive.showConflicts ? icalConflicts : [];
  const notificationSummary = deferredOverview
    ? `${visibleNewReservations.length} réservation${visibleNewReservations.length > 1 ? "s" : ""} sur ${formatNotificationDayLabel(
        notificationDayCount
      )} · ${visibleIcalConflicts.length} conflit${visibleIcalConflicts.length > 1 ? "s" : ""} iCal en attente`
    : "Chargement des notifications...";
  const mobileActionEvent = useMemo(
    () =>
      mobileActionState?.mode === "rotation-choice"
        ? buildTodayEvents(reservations, todayIso, lastVisibleIso).find((event) => event.id === mobileActionState.eventId) ?? null
        : null,
    [lastVisibleIso, mobileActionState, reservations, todayIso]
  );
  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ reservationId: string; tracking: ReservationPaymentTracking; booking_source: string }>).detail;
      setPrimaryOverview((previous) => previous ? { ...previous, reservations: previous.reservations.map((row) => row.id === detail.reservationId
        ? { ...row, payment_tracking: detail.tracking, booking_source: detail.booking_source } : row) } : previous);
      setMobilePaymentDetails((previous) => previous?.id === detail.reservationId && previous.reservation ? {
        ...previous, reservation: { ...previous.reservation, payment_tracking: detail.tracking, booking_source: detail.booking_source },
      } : previous);
    };
    const pricingChanged = (event: Event) => {
      const { reservationId } = (event as CustomEvent<{ reservationId: string }>).detail;
      void apiFetch<Reservation>(`/reservations/${encodeURIComponent(reservationId)}`).then(reservation => {
        setPrimaryOverview(previous => previous ? { ...previous, reservations: previous.reservations.map(row =>
          row.id === reservationId ? { ...row, ...reservation } : row) } : previous);
        setMobilePaymentDetails(previous => previous?.id === reservationId ? { ...previous, reservation } : previous);
      }).catch(() => {});
    };
    window.addEventListener(reservationPaymentChanged, changed);
    window.addEventListener("reservation:pricing-changed", pricingChanged);
    return () => {
      window.removeEventListener(reservationPaymentChanged, changed);
      window.removeEventListener("reservation:pricing-changed", pricingChanged);
    };
  }, []);

  const mobileActionReservation = useMemo(
    () =>
      mobileActionState?.mode === "actions"
        ? reservations.find((reservation) => reservation.id === mobileActionState.reservationId) ?? null
        : null,
    [mobileActionState, reservations]
  );

  const mobilePaymentReservationId = mobileActionReservation?.id;
  useEffect(() => {
    if (!mobilePaymentReservationId || currentUser?.permissions.canViewAmounts === false) return;
    const controller = new AbortController();
    setMobilePaymentDetails({ id: mobilePaymentReservationId });
    void apiFetch<Reservation>(`/reservations/${mobilePaymentReservationId}`, { signal: controller.signal })
      .then((reservation) => {
        if (!controller.signal.aborted) setMobilePaymentDetails({ id: mobilePaymentReservationId, reservation });
      })
      .catch(() => {
        if (!controller.signal.aborted) setMobilePaymentDetails({
          id: mobilePaymentReservationId, error: "Impossible de charger les règlements. Rouvrez la fiche pour réessayer.",
        });
      });
    return () => controller.abort();
  }, [mobilePaymentReservationId, currentUser?.permissions.canViewAmounts]);

  const closeMobileReservationActions = () => {
    setMobileActionState(null);
    setSourcePickerReservationId(null);
    setSourceUpdateError(null);
  };

  const updateMobileReservationSource = async (reservation: Reservation, source: string) => {
    if (source === getBookingSource(reservation)) return;

    setSourceUpdating(true);
    setSourceUpdateError(null);
    try {
      const updated = await apiFetch<{ id: string; booking_source: string }>(`/reservations/${reservation.id}/booking-source`, {
        method: "PATCH",
        json: { booking_source: source },
      });
      setPrimaryOverview((previous) =>
        previous
          ? {
              ...previous,
              reservations: previous.reservations.map((item) =>
                item.id === updated.id ? { ...item, booking_source: updated.booking_source } : item
              ),
            }
          : previous
      );
      setDeferredOverview((previous) =>
        previous
          ? {
              ...previous,
              new_reservations: previous.new_reservations.map((item) =>
                item.id === updated.id ? { ...item, booking_source: updated.booking_source } : item
              ),
            }
          : previous
      );
      setSourcePickerReservationId(null);
    } catch (err) {
      setSourceUpdateError(
        isApiError(err) ? err.message : "Impossible de modifier la source de la réservation."
      );
    } finally {
      setSourceUpdating(false);
    }
  };

  useEffect(() => {
    if (usesViewportScroll) return;
    closeMobileReservationActions();
  }, [usesViewportScroll]);

  const paymentColorMap = useMemo(
    () => buildPaymentColorMap(primaryOverview?.source_colors ?? DEFAULT_PAYMENT_SOURCE_COLORS),
    [primaryOverview?.source_colors]
  );

  const days = useMemo(
    () =>
      Array.from({ length: totalDays }, (_, index) => {
        const date = addUtcDays(todayDate, index);
        const iso = toIsoDate(date);
        const weekday = date.getUTCDay();
        return {
          iso,
          shortLabel: date.toLocaleDateString("fr-FR", { weekday: "short", timeZone: "UTC" }),
          dayNumber: date.toLocaleDateString("fr-FR", { day: "numeric", timeZone: "UTC" }),
          isToday: iso === todayIso,
          isTomorrow: iso === tomorrowIso,
          isWeekend: weekday === 0 || weekday === 6,
        };
      }),
    [todayDate, todayIso, tomorrowIso, totalDays]
  );

  const todayEvents = useMemo(
    () => buildTodayEvents(reservations, todayIso, lastVisibleIso),
    [reservations, todayIso, lastVisibleIso]
  );

  useEffect(() => {
    if (mobileActionState?.mode === "actions" && !mobileActionReservation) {
      closeMobileReservationActions();
      return;
    }
    if (mobileActionState?.mode === "rotation-choice" && !mobileActionEvent) {
      closeMobileReservationActions();
    }
  }, [mobileActionEvent, mobileActionReservation, mobileActionState]);

  const eventsByGite = useMemo(() => {
    const map = new Map<string, TodayEvent[]>();
    todayEvents.forEach((event) => {
      const list = map.get(event.giteId) ?? [];
      list.push(event);
      map.set(event.giteId, list);
    });
    return map;
  }, [todayEvents]);

  const timelineRows = useMemo<TimelineRow[]>(
    () =>
      gites.map((gite) => {
        const reservationsForGite = reservations.filter((reservation) => reservation.gite_id === gite.id);
        const blockedDateIsos = new Set<string>();

        const stays = reservationsForGite
          .map((reservation) => {
            const startIndex = clamp(diffUtcDays(parseIsoDate(reservation.date_entree), todayDate), 0, totalDays - 1);
            const endIndex = clamp(diffUtcDays(parseIsoDate(reservation.date_sortie), todayDate), 0, totalDays - 1);
            const occupiedStartIndex = Math.max(diffUtcDays(parseIsoDate(reservation.date_entree), todayDate), 0);
            const occupiedEndIndexExclusive = Math.min(diffUtcDays(parseIsoDate(reservation.date_sortie), todayDate), totalDays);

            for (let index = occupiedStartIndex; index < occupiedEndIndexExclusive; index += 1) {
              blockedDateIsos.add(toIsoDate(addUtcDays(todayDate, index)));
            }

            return {
              id: reservation.id,
              startRatio: getTimelineRatio(startIndex, totalDays),
              endRatio: getTimelineRatio(endIndex, totalDays),
              color: getPaymentColorFromMap(getBookingSource(reservation), paymentColorMap),
            } satisfies TimelineStay;
          })
          .sort((left, right) => left.startRatio - right.startRatio);

        const markers = (eventsByGite.get(gite.id) ?? [])
          .map((event) => {
            const index = diffUtcDays(parseIsoDate(event.dateIso), todayDate);
            if (index < 0 || index >= totalDays) return null;
            return {
              id: event.id,
              ratio: getTimelineRatio(index, totalDays),
              event,
            } satisfies TimelineMarker;
          })
          .filter((value): value is TimelineMarker => Boolean(value));

        return {
          gite,
          stays,
          markers,
          blockedDateIsos,
        };
      }),
    [eventsByGite, gites, paymentColorMap, reservations, todayDate, totalDays]
  );

  const eventsToday = useMemo(() => todayEvents.filter((event) => event.dateIso === todayIso), [todayEvents, todayIso]);
  const eventsTomorrow = useMemo(() => todayEvents.filter((event) => event.dateIso === tomorrowIso), [todayEvents, tomorrowIso]);
  const filledGiteCount = useMemo(
    () =>
      new Set(
        reservations
          .filter(
            (reservation) =>
              reservation.gite_id &&
              parseIsoDate(reservation.date_entree).getTime() <= todayDate.getTime() &&
              parseIsoDate(reservation.date_sortie).getTime() > todayDate.getTime()
          )
          .map((reservation) => reservation.gite_id as string)
      ).size,
    [reservations, todayDate]
  );
  const filledGiteRate = useMemo(() => (gites.length > 0 ? filledGiteCount / gites.length : 0), [filledGiteCount, gites.length]);
  const currentViewOccupation = useMemo(() => {
    const totalSlots = timelineRows.length * totalDays;
    if (totalSlots <= 0) {
      return {
        occupiedSlots: 0,
        totalSlots: 0,
        rate: 0,
      };
    }

    const occupiedSlots = timelineRows.reduce((sum, row) => sum + row.blockedDateIsos.size, 0);

    return {
      occupiedSlots,
      totalSlots,
      rate: occupiedSlots / totalSlots,
    };
  }, [timelineRows, totalDays]);

  const notificationItems = useMemo<TodayNotificationItem[]>(
    () =>
      [
        ...visibleNewReservations.map(
          (reservation) =>
            ({
              id: `reservation:${reservation.id}`,
              kind: "reservation",
              at: reservation.created_at,
              reservation,
            }) satisfies TodayNotificationItem
        ),
        ...visibleIcalConflicts.map(
          (conflict) =>
            ({
              id: `ical-conflict:${conflict.id}`,
              kind: "ical_conflict",
              at: conflict.detected_at,
              conflict,
            }) satisfies TodayNotificationItem
        ),
      ].sort((left, right) => new Date(right.at).getTime() - new Date(left.at).getTime()),
    [visibleIcalConflicts, visibleNewReservations]
  );

  const openMobileReservationEditPage = (reservation: Reservation) => {
    setSourcePickerReservationId(null);
    setSourceUpdateError(null);
    navigate(buildMobileReservationEditHref(reservation.id));
  };

  const openMobileActionForEvent = (event: TodayEvent) => {
    if (!usesViewportScroll) {
      if (widgetPreferences.options.timeline.desktopReservationAction === "drawer") {
        setDesktopActionEvent(event);
        return;
      }
      navigate(buildReservationFocusHref(event));
      return;
    }

    setSourcePickerReservationId(null);
    setSourceUpdateError(null);
    setMobileActionState((current) => {
      if (event.type === "both") {
        return current?.mode === "rotation-choice" && current.eventId === event.id ? null : { mode: "rotation-choice", eventId: event.id };
      }

      const cleaningCheckOccurrence = event.type === "arrival" ? "arrival" : "departure";
      return current?.mode === "actions"
        && current.reservationId === event.primaryReservation.id
        && current.cleaningCheckOccurrence === cleaningCheckOccurrence
        ? null
        : { mode: "actions", reservationId: event.primaryReservation.id, cleaningCheckOccurrence };
    });
  };

  const getMobileCardActionProps = (event: TodayEvent) =>
    usesViewportScroll
      ? {
          role: "button" as const,
          tabIndex: 0,
          onClick: () => openMobileActionForEvent(event),
          onKeyDown: (keyboardEvent: ReactKeyboardEvent<HTMLElement>) => {
            if (keyboardEvent.key !== "Enter" && keyboardEvent.key !== " ") return;
            keyboardEvent.preventDefault();
            openMobileActionForEvent(event);
          },
        }
      : {};

  const trashCollectionViews = useMemo(
    () => widgetPreferences.options.trash.collections.map((collection) => {
      const pickupDate = getNextTrashCollectionOccurrence(collection, trashNow);
      const color = pickupDate ? getTrashCollectionColor(collection, pickupDate) : collection.color;
      return { collection, pickupDate, color, textColor: getTrashTextColor(color) };
    }),
    [trashNow, widgetPreferences.options.trash.collections]
  );
  const nextTrashPickupTime = trashCollectionViews.reduce<number | null>((nearest, item) => {
    const time = item.pickupDate?.getTime();
    if (time === undefined) return nearest;
    return nearest === null || time < nearest ? time : nearest;
  }, null);
  const nextTrashPickupViews = nextTrashPickupTime === null
    ? []
    : trashCollectionViews.filter((item) => item.pickupDate?.getTime() === nextTrashPickupTime);
  const trashPickupLabel = nextTrashPickupTime === null
    ? "Aucune collecte configurée"
    : `${nextTrashPickupViews.map((item) => item.collection.name).join(" + ")} · ${getTrashPickupRelativeLabel(trashNow, new Date(nextTrashPickupTime))}`;

  const commitNotificationDayCount = (nextValue: number) => {
    updateWidgetPreferences((current) => ({
      ...current,
      options: {
        ...current.options,
        notificationArchive: { ...current.options.notificationArchive, dayCount: nextValue },
      },
    }));
    if (nextValue === notificationDayCount) return;
    setNotificationDayCount(nextValue);
    void loadDeferredData({ notificationDays: nextValue });
  };

  const updateCleaningReadiness = async (
    item: GiteCleaningReadiness,
    checked: boolean,
    direct = false,
    fullCleaningUserId?: string | null,
  ) => {
    if (cleaningReadinessBusyId) return;
    setCleaningReadinessBusyId(item.gite_id);
    try {
      const updated = await apiFetch<GiteCleaningReadiness>(
        `/today/cleaning-readiness/${encodeURIComponent(item.gite_id)}`,
        {
          method: "PUT",
          json: {
            checked,
            direct,
            ...(!checked ? { expected_departure_id: item.departure_reservation_id, expected_checked_at: item.checked_at } : {}),
            ...(fullCleaningUserId !== undefined ? { full_cleaning_user_id: fullCleaningUserId } : {}),
          },
        }
      );
      setPrimaryOverview((previous) => previous ? {
        ...previous,
        cleaning_readiness: previous.cleaning_readiness.map((candidate) =>
          candidate.gite_id === updated.gite_id ? updated : candidate
        ),
      } : previous);
      setCleaningReadinessUndo(checked ? updated : null);
      setCleaningPerformerPrompt(null);
      setSelectedCleaningGiteId(null);
      dispatchAppNotice({
        label: checked ? `${updated.gite_prefix} est prêt` : `Validation de ${updated.gite_prefix} annulée`,
        message: checked
          ? updated.next_arrival_date
            ? `La prochaine arrivée du ${new Date(`${updated.next_arrival_date}T00:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" })} est validée.`
            : "Le contrôle du gîte a été enregistré."
          : "Le gîte apparaît de nouveau dans la liste à vérifier.",
        tone: checked ? "success" : "neutral",
        timeoutMs: 4200,
        role: "status",
      });
      if (updated.notification_warning) {
        dispatchAppNotice({
          label: "Notification non envoyée",
          message: updated.notification_warning,
          tone: "warning",
          timeoutMs: 8000,
          role: "status",
        });
      }
    } catch (err) {
      dispatchAppNotice({
        label: checked ? "Contrôle non enregistré" : "Annulation impossible",
        message: err instanceof Error ? err.message : "Une erreur est survenue.",
        tone: "error",
        timeoutMs: 8000,
        role: "alert",
      });
    } finally {
      setCleaningReadinessBusyId(null);
    }
  };

  const beginDirectCleaningValidation = (item: GiteCleaningReadiness) => {
    if (!item.departure_has_cleaning_option) {
      void updateCleaningReadiness(item, true, true, null);
      return;
    }
    const assignees = primaryOverview?.cleaning_assignees ?? [];
    const currentWorker = currentUser?.roles.includes("worker") && currentUser.intervenantId
      ? assignees.find((candidate) => candidate.id === currentUser.id) ?? null
      : null;
    const assignedWorker = item.assignee_id
      ? assignees.find((candidate) => candidate.id === item.assignee_id) ?? null
      : null;

    if (assignedWorker && assignedWorker.id === currentWorker?.id) {
      void updateCleaningReadiness(item, true, true, assignedWorker.id);
      return;
    }
    if (!assignedWorker && currentWorker) {
      void updateCleaningReadiness(item, true, true, currentWorker.id);
      return;
    }
    if (!assignees.length) {
      dispatchAppNotice({
        label: "Intervenant requis",
        message: "Ajoutez un intervenant actif avant de comptabiliser ce ménage.",
        tone: "warning",
        timeoutMs: 8000,
        role: "alert",
      });
      return;
    }
    setCleaningPerformerPrompt({ item, selectedUserId: "" });
  };

  const updateCleaningTaskStatus = async (item: GiteCleaningReadiness, status: "in_progress" | "done") => {
    if (cleaningReadinessBusyId || !item.task_id) return;
    setCleaningReadinessBusyId(item.gite_id);
    try {
      const updated = await apiFetch<{ status: string; checked_at: string | null; notification_warning?: string | null }>(
        `/cleaning-tasks/${encodeURIComponent(item.task_id)}/status`,
        { method: "PATCH", json: { status } }
      );
      setPrimaryOverview((previous) => previous ? {
        ...previous,
        cleaning_readiness: previous.cleaning_readiness.map((candidate) =>
          candidate.departure_reservation_id === item.departure_reservation_id
            ? { ...candidate, task_status: updated.status, checked_at: updated.checked_at }
            : candidate
        ),
      } : previous);
      setSelectedCleaningGiteId(null);
      dispatchAppNotice({
        label: updated.status === "verified" ? `${item.gite_prefix} est prêt`
          : status === "in_progress" ? `Ménage de ${item.gite_prefix} commencé` : `Ménage de ${item.gite_prefix} terminé`,
        message: updated.status === "done" ? "Le contrôle du gîte reste à valider."
          : updated.status === "verified" ? "Le gîte a été marqué prêt."
          : "Le ménage est maintenant en cours.",
        tone: "success",
        timeoutMs: 4200,
        role: "status",
      });
      if (updated.notification_warning) {
        dispatchAppNotice({ label: "Notification non envoyée", message: updated.notification_warning,
          tone: "warning", timeoutMs: 8000, role: "status" });
      }
    } catch (err) {
      dispatchAppNotice({
        label: "Ménage non mis à jour",
        message: err instanceof Error ? err.message : "Une erreur est survenue.",
        tone: "error",
        timeoutMs: 8000,
        role: "alert",
      });
    } finally {
      setCleaningReadinessBusyId(null);
    }
  };

  useEffect(() => {
    if (!cleaningReadinessUndo) return;
    const timeoutId = window.setTimeout(() => setCleaningReadinessUndo(null), 30_000);
    return () => window.clearTimeout(timeoutId);
  }, [cleaningReadinessUndo]);

  const resolveIcalConflict = async (
    conflict: TodayIcalConflict,
    action: "keep_reservation" | "apply_ical" | "delete_reservation"
  ) => {
    setResolvingConflictId(conflict.id);
    setIcalConflictErrors((current) => {
      if (!current[conflict.id]) return current;
      const next = { ...current };
      delete next[conflict.id];
      return next;
    });
    try {
      setError(null);
      await apiFetch(`/today/ical-conflicts/${encodeURIComponent(conflict.id)}/resolve`, {
        method: "POST",
        json: { action },
      });
      dispatchAppNotice({
        label: "Conflit iCal résolu",
        message:
          action === "keep_reservation"
            ? "La réservation actuelle a été conservée."
            : action === "apply_ical"
              ? "La version iCal a été appliquée."
              : "La réservation a été supprimée.",
        tone: "success",
        timeoutMs: 4200,
        role: "status",
      });
      await loadData({ preserveContent: true });
    } catch (err) {
      let message = (err as Error).message;
      if (isApiError(err) && Array.isArray((err.payload as any)?.conflicts)) {
        const conflicts = (err.payload as any).conflicts as Array<{ label?: string }>;
        const suffix = conflicts.map((item) => item.label).filter(Boolean).join(" · ");
        if (suffix) {
          message = `${message} ${suffix}`;
        }
      }
      setIcalConflictErrors((current) => ({ ...current, [conflict.id]: message }));
      dispatchAppNotice({
        label: action === "apply_ical" ? "iCal non appliqué" : "Conflit iCal non résolu",
        message,
        tone: "error",
        timeoutMs: 8000,
        role: "alert",
      });
    } finally {
      setResolvingConflictId(null);
    }
  };

  if (loading) {
    return (
      <div className={`today-page${usesViewportScroll && mobileActionState ? " today-page--mobile-overlay-visible" : ""}`}>
        <section className="card today-hero">
          <div className="section-title">Aujourd&apos;hui</div>
          <div className="field-hint">Chargement de la vue opérationnelle...</div>
        </section>
      </div>
    );
  }

  const hasMobileOverlay = usesViewportScroll && Boolean(mobileActionState);

  const movementClock = getParisMovementClock(trashNow);
  const nextMovement = getNextReservationMovement(reservations, lastVisibleIso, movementClock);
  const movementGite = nextMovement?.reservation.gite;
  const movementDate = nextMovement?.date === movementClock.date ? null : nextMovement?.date;
  const movementDateLabel = movementDate ? getEventDateLabel(movementDate) : null;
  const movementShortDate = movementDate ? parseIsoDate(movementDate).toLocaleDateString("fr-FR", {
    day: "2-digit", month: "2-digit", timeZone: "UTC",
  }) : null;

  const openNextMovement = () => {
    if (!nextMovement || !movementGite) return;
    const { reservation, type, date } = nextMovement;
    openMobileActionForEvent({
      id: `movement:${reservation.id}:${type}`,
      type,
      dateIso: date,
      giteId: movementGite.id,
      giteName: movementGite.nom,
      gitePrefix: movementGite.prefixe_contrat,
      source: getBookingSource(reservation),
      arrivalReservation: type === "arrival" ? reservation : null,
      departureReservation: type === "depart" ? reservation : null,
      primaryReservation: reservation,
    });
  };

  const taskSummaries = primaryOverview?.task_summaries_by_gite ?? {};
  const taskCount = Object.values(taskSummaries).reduce((total, summary) => total + summary.short_open + summary.long_open, 0);
  const taskActions: TodayAction[] = tasksEnabled ? gites.map((gite) => {
    const summary = taskSummaries[gite.id];
    const count = (summary?.short_open ?? 0) + (summary?.long_open ?? 0);
    const detail = count > 0 ? `${count} tâche${count > 1 ? "s" : ""} à faire` : "Aucune tâche à faire";
    return {
      id: gite.id,
      name: gite.nom,
      initials: gite.prefixe_contrat?.trim().slice(0, 2) || gite.nom.slice(0, 2),
      label: `Tâches de ${gite.nom} · ${detail}`,
      detail,
      badge: count > 0 ? (count > 99 ? "99+" : String(count)) : undefined,
      tone: summary?.short_open ? "short" : summary?.long_open ? "long" : undefined,
      opensDialog: true,
      onSelect: () => setTaskDrawerGite({ id: gite.id, name: gite.nom }),
    };
  }) : [];

  const cleaningActions: TodayAction[] = pendingCleaningReadiness.map((item) => {
    const urgent = item.next_arrival_date === todayIso;
    const late = isCleaningReadinessLate(item, trashNow);
    const deadline = item.due_at ? new Date(item.due_at).toLocaleTimeString("fr-FR", {
      hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris",
    }).replace(":00", "h") : null;
    const status = item.task_status === "done" ? "Contrôle à valider"
      : item.task_status === "in_progress" ? "Ménage en cours"
      : `Départ du ${formatLongDate(item.departure_date)}`;
    const timing = late ? "Heure d’arrivée passée"
      : urgent ? (deadline ? `Échéance à ${deadline}` : "Arrivée aujourd’hui")
      : null;
    const detail = [status, timing, item.departure_has_cleaning_option ? "Option ménage" : null].filter(Boolean).join(" · ");
    return {
      id: item.gite_id,
      name: item.gite_name,
      initials: item.gite_prefix.trim().slice(0, 2) || item.gite_name.trim().slice(0, 1),
      label: `${usesDirectCleaningValidation ? "Valider" : "Gérer"} le ménage de ${item.gite_name} · ${detail}`,
      detail,
      badge: (urgent && deadline) || (item.departure_has_cleaning_option ? "M" : undefined),
      tone: urgent ? "urgent" : item.departure_has_cleaning_option ? "option" : undefined,
      disabled: Boolean(cleaningReadinessBusyId),
      opensDialog: !usesDirectCleaningValidation,
      onSelect: () => usesDirectCleaningValidation
        ? beginDirectCleaningValidation(item)
        : setSelectedCleaningGiteId(item.gite_id),
    };
  });

  return (
    <div className={`today-page${hasMobileOverlay ? " today-page--mobile-overlay-visible" : ""}`}>
      {actionBarHost ? createPortal(
        <TodayActionBar
          tasks={taskActions}
          taskCount={taskCount}
          cleaning={cleaningActions}
          movement={nextMovement && movementGite ? {
            icon: getEventIcon(nextMovement.type),
            typeLabel: getMarkerVariantLabel(nextMovement.type),
            gite: movementGite.nom,
            initials: movementGite.prefixe_contrat.trim().slice(0, 2).toUpperCase() || movementGite.nom.slice(0, 2).toUpperCase(),
            time: nextMovement.time.replace(/^0/, "").replace(/:00$/, " h").replace(":", " h "),
            dateLabel: movementDateLabel,
            shortDate: movementShortDate,
            opensDialog: !usesViewportScroll && widgetPreferences.options.timeline.desktopReservationAction === "drawer",
            onSelect: openNextMovement,
          } : undefined}
          undo={cleaningReadinessUndo ? (
            <div className="today-action-bar__undo">
              <span role="status">{cleaningReadinessUndo.gite_prefix} prêt pour la prochaine arrivée{cleaningReadinessUndo.checked_by_name ? ` · validé par ${cleaningReadinessUndo.checked_by_name}` : ""}.</span>
              <div>
                {tasksEnabled ? (
                  <button type="button" onClick={() => setTaskDrawerGite({
                    id: cleaningReadinessUndo.gite_id,
                    name: cleaningReadinessUndo.gite_name,
                    reservationId: cleaningReadinessUndo.departure_reservation_id,
                  })}>Ajouter une tâche</button>
                ) : null}
                <button type="button" disabled={Boolean(cleaningReadinessBusyId)}
                  onClick={() => void updateCleaningReadiness(cleaningReadinessUndo, false)}>Annuler la validation</button>
              </div>
            </div>
          ) : undefined}
        />,
        actionBarHost,
      ) : null}
      {taskDrawerGite ? (
        <GiteTasksDrawer
          open
          giteId={taskDrawerGite.id}
          giteName={taskDrawerGite.name}
          reservationId={taskDrawerGite.reservationId}
          sourceType={taskDrawerGite.reservationId ? "check" : "manual"}
          onClose={() => setTaskDrawerGite(null)}
          onChanged={(summary) => updateGiteTaskSummary(taskDrawerGite.id, summary)}
        />
      ) : null}
      {selectedCleaningReadiness ? (
        <ReservationDetailsDrawer
          open
          title={selectedCleaningReadiness.gite_name}
          eyebrow="Ménage"
          summary={[`Départ du ${formatLongDate(selectedCleaningReadiness.departure_date)}`]}
          busy={Boolean(cleaningReadinessBusyId)}
          onClose={() => setSelectedCleaningGiteId(null)}
        >
          {!selectedCleaningAvailable && selectedCleaningReadiness.task_starts_at ? (
            <p>Ménage prévu à partir du {new Date(selectedCleaningReadiness.task_starts_at).toLocaleString("fr-FR", {
              day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris",
            })}.</p>
          ) : selectedCleaningReadiness.task_status === "in_progress" ? <p>Ménage en cours.</p>
            : selectedCleaningReadiness.task_status === "done" ? <p>Ménage terminé, en attente de contrôle.</p>
            : !selectedCleaningReadiness.task_id ? <p>Aucun ménage n’est planifié pour ce départ.</p>
            : null}
          <div className="today-cleaning-readiness__panel-actions">
            {selectedCleaningAvailable && selectedCleaningReadiness.task_id && selectedCleaningReadiness.task_status === "planned" ? (
              <button type="button" disabled={Boolean(cleaningReadinessBusyId)}
                onClick={() => void updateCleaningTaskStatus(selectedCleaningReadiness, "in_progress")}>Commencer le ménage</button>
            ) : null}
            {selectedCleaningAvailable && selectedCleaningReadiness.task_id && (selectedCleaningReadiness.task_status === "planned" || selectedCleaningReadiness.task_status === "in_progress") ? (
              <button type="button" disabled={Boolean(cleaningReadinessBusyId)}
                onClick={() => void updateCleaningTaskStatus(selectedCleaningReadiness, "done")}>Ménage terminé</button>
            ) : null}
            {canManageCleaningReadiness && (!selectedCleaningReadiness.task_status || selectedCleaningReadiness.task_status === "done") ? (
              <button type="button" disabled={Boolean(cleaningReadinessBusyId)}
                onClick={() => void updateCleaningReadiness(selectedCleaningReadiness, true)}>Valider le contrôle</button>
            ) : null}
          </div>
        </ReservationDetailsDrawer>
      ) : null}
      <section className="today-calendar-card">
        <div className="today-section-head today-section-head--calendar">
          <div>
            <div className="section-title">Calendrier</div>
            <div className="field-hint">
              {totalDays} jours glissants · {gites.length} gîte{gites.length > 1 ? "s" : ""}
            </div>
          </div>
          <div className="today-calendar-occupation">
            <div className="today-calendar-occupation__copy">
              <strong>
                {currentViewOccupation.occupiedSlots}/{currentViewOccupation.totalSlots}
              </strong>
            </div>
            <OccupationGaugeDial
              id={`today-view-occupation-${todayIso}`}
              occupation={currentViewOccupation.rate}
              highlighted={false}
              animate={false}
              size={{ width: 56, height: 26 }}
              className="today-calendar-occupation__gauge"
            />
          </div>
        </div>
        {cleaningPerformerPrompt ? (
          <ReservationDetailsDrawer
            open
            title="Qui a réalisé le ménage ?"
            eyebrow="Attribution du ménage"
            summary={[cleaningPerformerPrompt.item.gite_name, `Départ du ${formatLongDate(cleaningPerformerPrompt.item.departure_date)}`]}
            busy={Boolean(cleaningReadinessBusyId)}
            onClose={() => setCleaningPerformerPrompt(null)}
          >
            <form className="today-cleaning-performer__form" onSubmit={(event) => {
              event.preventDefault();
              void updateCleaningReadiness(cleaningPerformerPrompt.item, true, true, cleaningPerformerPrompt.selectedUserId);
            }}>
              {cleaningPerformerPrompt.item.assignee_id && cleaningPerformerPrompt.item.assignee_id !== currentUser?.id ? (
                <p className="today-cleaning-performer__notice">
                  Ce ménage était attribué à <strong>{cleaningPerformerPrompt.item.assignee_name ?? "un autre intervenant"}</strong>. Le contrôle restera enregistré au nom de {currentUser?.displayName ?? "la personne connectée"}.
                </p>
              ) : null}
              <div className="help-field">
                <label className="field">Ménage réalisé par
                  <select value={cleaningPerformerPrompt.selectedUserId} onChange={(event) => setCleaningPerformerPrompt((current) => current ? { ...current, selectedUserId: event.target.value } : current)}>
                    <option value="">Choisir l’intervenant…</option>
                    {(primaryOverview?.cleaning_assignees ?? []).map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.name}{assignee.id === currentUser?.id ? " (moi)" : ""}</option>)}
                  </select>
                </label>
                <HelpPopover label="Attribution du ménage" documentationHref={helpDocumentation("README.md", "ménages")}>
                  Le forfait du ménage sera comptabilisé pour cette personne. Le contrôle sera attribué à l’utilisateur connecté.
                </HelpPopover>
              </div>
              <div className="today-cleaning-performer__actions">
                <button type="button" className="secondary" disabled={Boolean(cleaningReadinessBusyId)} onClick={() => setCleaningPerformerPrompt(null)}>Annuler</button>
                <button type="submit" disabled={Boolean(cleaningReadinessBusyId) || !cleaningPerformerPrompt.selectedUserId}>{cleaningReadinessBusyId ? "Validation…" : "Valider le ménage"}</button>
              </div>
            </form>
          </ReservationDetailsDrawer>
        ) : null}
        <div className="today-timeline__viewport">
          <div className="today-timeline today-timeline__content">
            <div className="today-timeline__weekend-bands" aria-hidden="true">
              {days.map((day) => (
                <span
                  key={`${day.iso}:weekend-band`}
                  className={[
                    "today-timeline__weekend-band",
                    day.isWeekend ? "today-timeline__weekend-band--visible" : "",
                    day.isToday ? "today-timeline__weekend-band--today" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                />
              ))}
            </div>
            <div className="today-timeline__header">
              {days.map((day) => (
                <div
                  key={day.iso}
                  className={[
                    "today-timeline__day",
                    day.isWeekend ? "today-timeline__day--weekend" : "",
                    day.isToday ? "today-timeline__day--today" : "",
                    day.isTomorrow ? "today-timeline__day--tomorrow" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <span>{day.shortLabel}</span>
                  <strong>{day.dayNumber}</strong>
                </div>
              ))}
            </div>

            <div className="today-timeline__rows">
              {timelineRows.map((row) => (
                <div key={row.gite.id} className="today-timeline__row">
                  <div
                    className={`today-timeline__rail${
                      row.markers.some((marker) => getEventOptionBadges(marker.event).length > 0)
                        ? " today-timeline__rail--has-options"
                        : ""
                    }`}
                  >
                    <div className="today-timeline__axis" />

                    {days.map((day, index) => (
                      row.blockedDateIsos.has(day.iso) ? null : (
                        <button
                          key={`${row.gite.id}:${day.iso}`}
                          type="button"
                          className={[
                            "today-timeline__tick today-timeline__tick-button",
                            day.isToday ? "today-timeline__tick--today" : "",
                            day.isTomorrow ? "today-timeline__tick--tomorrow" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          style={{
                            left: `calc(var(--today-timeline-edge-space) + (100% - (var(--today-timeline-edge-space) * 2)) * ${getTimelineRatio(
                              index,
                              totalDays
                            )})`,
                          }}
                          onClick={() =>
                            navigate(
                              usesViewportScroll
                                ? buildMobileReservationCreateHref(row.gite.id, day.iso)
                                : buildReservationCreateHref(row.gite.id, day.iso)
                            )
                          }
                          title={`Nouvelle réservation ${row.gite.nom} à partir du ${getEventDateLabel(day.iso)}`}
                          aria-label={`Créer une réservation pour ${row.gite.nom} à partir du ${getEventDateLabel(day.iso)}`}
                        />
                      )
                    ))}

                    {row.stays.map((stay) => (
                      <span
                        key={stay.id}
                        className="today-timeline__stay"
                        style={{
                          left: `calc(var(--today-timeline-edge-space) + (100% - (var(--today-timeline-edge-space) * 2)) * ${stay.startRatio})`,
                          right: `calc(var(--today-timeline-edge-space) + (100% - (var(--today-timeline-edge-space) * 2)) * ${1 - stay.endRatio})`,
                          background: stay.color,
                        }}
                      />
                    ))}

                    {row.markers.map((marker) => {
                      const prefix =
                        marker.event.gitePrefix.trim().slice(0, 2).toUpperCase() ||
                        marker.event.giteName.trim().slice(0, 1).toUpperCase();
                      const optionBadges = getEventOptionBadges(marker.event);
                      const cleaningChecked = Boolean(getEventCleaningCheckedAt(marker.event, cleaningReadinessByArrivalId));
                      const openShortTaskCount = primaryOverview?.task_summaries_by_gite?.[marker.event.giteId]?.short_open ?? 0;

                      return (
                        <button
                          key={marker.id}
                          type="button"
                          className={[
                            "today-timeline__marker",
                            marker.event.dateIso === todayIso ? "today-timeline__marker--pulse" : "",
                            cleaningChecked ? "today-timeline__marker--cleaning-checked" : "",
                            openShortTaskCount > 0 ? "today-timeline__marker--has-short-tasks" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        style={{
                          left: `calc(var(--today-timeline-edge-space) + (100% - (var(--today-timeline-edge-space) * 2)) * ${marker.ratio})`,
                          background:
                            marker.event.source ? getPaymentColorFromMap(marker.event.source, paymentColorMap) : getGiteColor(marker.event.primaryReservation.gite),
                        }}
                          onClick={() => openMobileActionForEvent(marker.event)}
                          title={`${getMarkerVariantLabel(marker.event.type)} · ${marker.event.giteName} · Ouvrir la réservation`}
                          aria-label={`${getMarkerVariantLabel(marker.event.type)} ${marker.event.giteName}, ouvrir la réservation${
                            optionBadges.length > 0
                              ? `, options : ${optionBadges
                                  .map((badge) => `${badge.label}${badge.muted ? " au départ" : ""}`)
                                  .join(", ")}`
                              : ""
                          }${cleaningChecked ? ", ménage vérifié" : ""}${openShortTaskCount > 0 ? `, ${openShortTaskCount} tâche${openShortTaskCount > 1 ? "s" : ""} légère${openShortTaskCount > 1 ? "s" : ""} à faire` : ""}`}
                        >
                          {cleaningChecked ? (
                            <>
                              <span className="today-timeline__cleaning-ring" aria-hidden="true" />
                              <span className="today-timeline__cleaning-check" aria-hidden="true">✓</span>
                            </>
                          ) : null}
                          {openShortTaskCount > 0 ? <span className="today-timeline__task-ring" aria-hidden="true" /> : null}
                          <span className="today-timeline__marker-prefix">{prefix}</span>
                          <span className="today-timeline__marker-icon">{getEventIcon(marker.event.type)}</span>
                          <ReservationOptionBadges badges={optionBadges} layout="orbit" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="today-utility-strip" aria-label="Mes widgets du jour">
        <div className="today-widgets__toolbar">
          <div>
            <span className="today-widgets__eyebrow">Tableau de bord</span>
            <strong>Mes widgets</strong>
          </div>
          <button type="button" className="today-widgets__manage-button" onClick={() => openWidgetManager()}>
            <span aria-hidden="true">＋</span>
            Gérer les widgets
          </button>
        </div>

        {widgetPreferences.widgets.trash.enabled ? (
        <div
          className="today-utility-strip__block today-utility-strip__block--trash"
          data-widget-width={widgetPreferences.widgets.trash.width}
          style={{ order: widgetPreferences.order.indexOf("trash") + 1 }}
        >
          <div className="today-widget__header">
            <span className="today-utility-strip__label">Poubelles</span>
            <button type="button" className="today-widget__options" onClick={() => openWidgetManager("trash")} aria-label="Options du widget Poubelles">
              <WidgetSettingsIcon />
            </button>
          </div>
          <div className="today-trash-inline__chips">
            {trashCollectionViews.map(({ collection, pickupDate, color, textColor }) => (
              <span
                key={collection.id}
                className="today-trash-chip"
                title={pickupDate ? `Prochain passage : ${formatTrashPickupDateLabel(pickupDate)}` : undefined}
                style={{ "--today-trash-bg": color, "--today-trash-fg": textColor } as CSSProperties}
              >
                <TrashIcon />
                {collection.name}
              </span>
            ))}
            {trashCollectionViews.length === 0 ? <span className="today-widget__empty-copy">Aucune collecte</span> : null}
          </div>
          {widgetPreferences.options.trash.showNextPickup ? <div className="today-utility-strip__detail">
            {deferredOverview && unassignedCount > 0 ? <span>{unassignedCount} sans gîte masquée(s)</span> : null}
            {!deferredOverview && deferredLoading ? <span>Chargement des indicateurs...</span> : null}
            <span>
              Prochain passage : <strong>{trashPickupLabel}</strong>
            </span>
          </div> : null}
        </div>
        ) : null}

        {widgetPreferences.widgets.occupancy.enabled ? (
          <div
            className="today-utility-strip__block today-utility-strip__block--fill"
            data-widget-width={widgetPreferences.widgets.occupancy.width}
            style={{ order: widgetPreferences.order.indexOf("occupancy") + 1 }}
          >
            <div className="today-widget__header">
              <span className="today-utility-strip__label">Remplissage</span>
              <button type="button" className="today-widget__options" onClick={() => openWidgetManager("occupancy")} aria-label="Options du widget Remplissage">
                <WidgetSettingsIcon />
              </button>
            </div>
            <div className="today-utility-strip__fill">
              {widgetPreferences.options.occupancy.showGauge ? <OccupationGaugeDial
                id={`today-fill-rate-${todayIso}`}
                occupation={filledGiteRate}
                highlighted={false}
                animate={false}
                size={{ width: 74, height: 34 }}
                className="today-utility-strip__fill-gauge"
              /> : null}
              <div className="today-utility-strip__fill-copy">
                {widgetPreferences.options.occupancy.showPercentage ? <strong>{Math.round(filledGiteRate * 100)}%</strong> : null}
                {widgetPreferences.options.occupancy.showCount ? (
                  <span>{filledGiteCount}/{gites.length || 0} gîte{gites.length > 1 ? "s" : ""}</span>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {widgetPreferences.widgets.hours.enabled ? (
          <div
            className="today-utility-strip__block today-utility-strip__block--hours"
            data-widget-width={widgetPreferences.widgets.hours.width}
            style={{ order: widgetPreferences.order.indexOf("hours") + 1 }}
          >
            <div className="today-widget__header">
              <span className="today-utility-strip__label">Heures</span>
              <button type="button" className="today-widget__options" onClick={() => openWidgetManager("hours")} aria-label="Options du widget Heures">
                <WidgetSettingsIcon />
              </button>
            </div>
            <TodayIntervenantHours
              today={todayIso}
              showDatePicker={widgetPreferences.options.hours.showDatePicker}
              showTotals={widgetPreferences.options.hours.showTotals}
              quickMinutes={widgetPreferences.options.hours.quickMinutes}
            />
          </div>
        ) : null}

        {widgetPreferences.widgets.revenue.enabled ? (
        <div
          className="today-utility-strip__block today-utility-strip__block--revenue"
          data-widget-width={widgetPreferences.widgets.revenue.width}
          style={{ order: widgetPreferences.order.indexOf("revenue") + 1 }}
        >
          <div className="today-utility-strip__section-head">
            <div className="today-widget__header">
              <span className="today-utility-strip__label">Revenus nets moyens</span>
              <button type="button" className="today-widget__options" onClick={() => openWidgetManager("revenue")} aria-label="Options du widget Revenus nets moyens">
                <WidgetSettingsIcon />
              </button>
            </div>
            <span>Sélectionnez un montant pour le détail</span>
          </div>
          <div
            className="today-revenue-mini"
            aria-label="Revenus mensuels moyens nets"
            style={{ "--today-revenue-column-count": Math.max(1, visibleRevenueAverages.length) } as CSSProperties}
          >
            {visibleRevenueAverages.map((metric) => {
              const popoverId = `today-revenue-popover-${metric.id}`;
              const comparisonDirection = !metric.comparison || metric.comparison.difference === 0
                ? "flat"
                : metric.comparison.difference > 0
                  ? "up"
                  : "down";
              return (
                <div
                  key={metric.id}
                  className={`reservations-summary-explainer today-revenue-mini__explainer${
                    openRevenueMetricId === metric.id ? " is-open" : ""
                  }`}
                  tabIndex={0}
                  aria-describedby={popoverId}
                  aria-expanded={openRevenueMetricId === metric.id}
                  onClick={(event) => {
                    event.stopPropagation();
                    const trigger = event.currentTarget;
                    setOpenRevenueMetricId((current) => {
                      if (current !== metric.id) return metric.id;
                      trigger.blur();
                      return null;
                    });
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    event.stopPropagation();
                    const trigger = event.currentTarget;
                    setOpenRevenueMetricId((current) => {
                      if (current !== metric.id) return metric.id;
                      trigger.blur();
                      return null;
                    });
                  }}
                >
                  <div
                    className={`today-revenue-mini__item${
                      widgetPreferences.options.revenue.highlightCurrentMonth && metric.id === "current_month" ? " today-revenue-mini__item--current" : ""
                    }`}
                  >
                    <span>
                      <i aria-hidden="true">{getRevenueAverageIcon(metric.id)}</i>
                      {metric.label}
                    </span>
                    <strong>{formatWidgetRevenueAmount(metric.net_average_monthly_revenue)}</strong>
                    {widgetPreferences.options.revenue.showTrends && metric.comparison ? (
                      <div
                        className={`today-revenue-mini__trend today-revenue-mini__trend--${comparisonDirection}`}
                        title={`Écart par rapport à ${metric.comparison.reference_label}${
                          metric.comparison.prorated
                            ? `, montants proratisés sur ${metric.comparison.elapsed_days} jours`
                            : ""
                        } (hors frais perso récurrents) : ${
                          formatWidgetRevenueAmount(metric.comparison.reference_net_revenue)
                        }`}
                      >
                        <RevenueTrendIcon direction={comparisonDirection} />
                        <small>{metric.comparison.difference > 0 ? "+" : ""}{formatWidgetRevenueAmount(metric.comparison.difference)}</small>
                      </div>
                    ) : null}
                  </div>
                  <span
                    id={popoverId}
                    className="reservations-summary-popover today-revenue-mini__popover"
                    role="tooltip"
                    aria-hidden="true"
                  >
                    <div className="reservations-summary-popover__title">
                      Détail · {metric.label}
                    </div>
                    {widgetPreferences.options.revenue.showGrossRevenue ? <div className="reservations-summary-popover__row">
                      <span>Revenus bruts</span>
                      <strong>{formatWidgetRevenueAmount(metric.gross_revenue)}</strong>
                    </div> : null}
                    {widgetPreferences.options.revenue.showExpenses ? <div className="reservations-summary-popover__row">
                      <span>Dépenses totales</span>
                      <strong>{formatWidgetRevenueAmount(metric.expenses)}</strong>
                    </div> : null}
                    {widgetPreferences.options.revenue.showExpenseBreakdown ? <>
                      <div className="reservations-summary-popover__title today-revenue-mini__popover-section-title">
                        Répartition des dépenses
                      </div>
                      <div className="reservations-summary-popover__row">
                        <span>Frais des gîtes</span>
                        <strong>{formatWidgetRevenueAmount(metric.gite_expenses)}</strong>
                      </div>
                      {metric.id !== "last_24_months" ? (
                        <div className="reservations-summary-popover__row">
                          <span>Frais perso ponctuels</span>
                          <strong>{formatWidgetRevenueAmount(metric.personal_occasional_expenses)}</strong>
                        </div>
                      ) : null}
                    </> : null}
                    {widgetPreferences.options.revenue.showOccasionalExpenses && (metric.personal_expense_details ?? []).filter((detail) => detail.kind === "occasional").length > 0 ? (
                      <>
                        <div className="reservations-summary-popover__title today-revenue-mini__popover-section-title">
                          Frais perso ponctuels
                        </div>
                        {(metric.personal_expense_details ?? [])
                          .filter((detail) => detail.kind === "occasional")
                          .map((detail) => (
                            <div className="reservations-summary-popover__row" key={`occasional-${detail.id}`}>
                              <span className="today-revenue-mini__expense-label">
                                {detail.label}
                                <small>
                                  {[
                                    detail.status === "planned" ? "Prévu" : "Payé",
                                    detail.category_name,
                                    detail.manager_name,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </small>
                              </span>
                              <strong>{formatWidgetRevenueAmount(detail.period_expenses)}</strong>
                            </div>
                          ))}
                      </>
                    ) : null}
                    <div className="reservations-summary-popover__note">
                      {metric.id === "last_24_months"
                        ? `Moyenne nette mensuelle hors frais perso ponctuels : (revenus − dépenses) ÷ ${metric.month_count} mois.`
                        : "Montant net : revenus − dépenses."}
                    </div>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        ) : null}

        {widgetPreferences.widgets.notification_archive.enabled ? (
        <div
          className="today-utility-strip__block today-utility-strip__block--archive"
          data-widget-width={widgetPreferences.widgets.notification_archive.width}
          style={{ order: widgetPreferences.order.indexOf("notification_archive") + 1 }}
        >
          <div className="today-utility-strip__slider-head">
            <div className="today-widget__header today-widget__header--grow">
              <span className="today-utility-strip__label">Archives notifications</span>
              <button type="button" className="today-widget__options" onClick={() => openWidgetManager("notification_archive")} aria-label="Options du widget Archives notifications">
                <WidgetSettingsIcon />
              </button>
            </div>
            <strong>{formatNotificationDayLabel(notificationSliderValue)}</strong>
          </div>
          <input
            type="range"
            min={1}
            max={5}
            step={1}
            value={notificationSliderValue}
            className="today-utility-strip__slider"
            disabled={deferredLoading && !deferredOverview}
            onChange={(event) => setNotificationSliderValue(Number(event.target.value))}
            onPointerUp={() => commitNotificationDayCount(notificationSliderValue)}
            onBlur={() => commitNotificationDayCount(notificationSliderValue)}
            onKeyUp={(event) => {
              if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) {
                return;
              }
              commitNotificationDayCount(Number((event.currentTarget as HTMLInputElement).value));
            }}
            aria-label="Nombre de jours d'archives des notifications"
          />
          <div className="today-utility-strip__scale" aria-hidden="true">
            <span>1 j</span>
            <span>5 j</span>
          </div>
        </div>
        ) : null}

        {Object.values(widgetPreferences.widgets).every((widget) => !widget.enabled) ? (
          <div className="today-widgets__empty">
            <span aria-hidden="true">▦</span>
            <strong>Votre espace de widgets est vide</strong>
            <p>Installez les indicateurs utiles à votre quotidien.</p>
            <button type="button" className="primary" onClick={() => openWidgetManager()}>Installer un widget</button>
          </div>
        ) : null}
      </section>

      {widgetManagerOpen ? (
        <div className="today-widget-manager" role="dialog" aria-modal="true" aria-labelledby="today-widget-manager-title">
          <button type="button" className="today-widget-manager__backdrop" onClick={() => setWidgetManagerOpen(false)} aria-label="Fermer la gestion des widgets" />
          <aside className="today-widget-manager__panel">
            <header className="today-widget-manager__header">
              <div>
                <span className="today-widgets__eyebrow">Personnalisation</span>
                <h2 id="today-widget-manager-title">Gérer mes widgets</h2>
                <p>{Object.values(widgetPreferences.widgets).filter((widget) => widget.enabled).length} widget(s) installé(s)</p>
              </div>
              <button type="button" className="today-widget-manager__close" onClick={() => setWidgetManagerOpen(false)} aria-label="Fermer">×</button>
            </header>

            <div className="today-widget-manager__content">
              <TodayReservationClickSetting
                value={widgetPreferences.options.timeline.desktopReservationAction}
                onChange={(desktopReservationAction) => updateWidgetPreferences((current) => ({
                  ...current, options: { ...current.options, timeline: { desktopReservationAction } },
                }))}
              />
              {TODAY_WIDGET_CATALOG.map((catalogWidget) => {
                const widget = widgetPreferences.widgets[catalogWidget.id];
                const enabledOrder = widgetPreferences.order.filter((id) => widgetPreferences.widgets[id].enabled);
                const enabledIndex = enabledOrder.indexOf(catalogWidget.id);
                return (
                  <section
                    key={catalogWidget.id}
                    className={`today-widget-setting${widgetManagerFocusId === catalogWidget.id ? " is-focused" : ""}`}
                    data-widget-settings-id={catalogWidget.id}
                  >
                    <div className="today-widget-setting__summary">
                      <div className="today-widget-setting__icon" aria-hidden="true">{catalogWidget.label.slice(0, 1)}</div>
                      <div>
                        <strong>{catalogWidget.label}</strong>
                        <p>{catalogWidget.description}</p>
                      </div>
                      <button
                        type="button"
                        className={widget.enabled ? "today-widget-setting__toggle is-installed" : "today-widget-setting__toggle"}
                        onClick={() => setWidgetEnabled(catalogWidget.id, !widget.enabled)}
                      >
                        {widget.enabled ? "Installé" : "Installer"}
                      </button>
                    </div>

                    {widget.enabled ? (
                      <div className="today-widget-setting__options">
                        <label>
                          <span>Largeur</span>
                          <select value={widget.width} onChange={(event) => setWidgetWidth(catalogWidget.id, event.target.value as TodayWidgetWidth)}>
                            <option value="small">Compacte</option>
                            <option value="medium">Moyenne</option>
                            <option value="large">Large</option>
                            <option value="full">Ligne entière</option>
                          </select>
                        </label>
                        <div className="today-widget-setting__order" aria-label={`Position du widget ${catalogWidget.label}`}>
                          <span>Position</span>
                          <div>
                            <button type="button" disabled={enabledIndex <= 0} onClick={() => updateWidgetPreferences((current) => moveTodayWidget(current, catalogWidget.id, -1))} aria-label={`Déplacer ${catalogWidget.label} vers le haut`}>↑</button>
                            <button type="button" disabled={enabledIndex < 0 || enabledIndex >= enabledOrder.length - 1} onClick={() => updateWidgetPreferences((current) => moveTodayWidget(current, catalogWidget.id, 1))} aria-label={`Déplacer ${catalogWidget.label} vers le bas`}>↓</button>
                          </div>
                        </div>

                        {catalogWidget.id === "trash" ? (
                          <label className="today-widget-setting__check">
                            <input
                              type="checkbox"
                              checked={widgetPreferences.options.trash.showNextPickup}
                              onChange={(event) => updateWidgetPreferences((current) => ({
                                ...current,
                                options: { ...current.options, trash: { ...current.options.trash, showNextPickup: event.target.checked } },
                              }))}
                            />
                            Afficher le prochain passage
                          </label>
                        ) : null}
                        {catalogWidget.id === "occupancy" ? (
                          <label className="today-widget-setting__check">
                            <input
                              type="checkbox"
                              checked={widgetPreferences.options.occupancy.showCount}
                              onChange={(event) => updateWidgetPreferences((current) => ({
                                ...current,
                                options: { ...current.options, occupancy: { ...current.options.occupancy, showCount: event.target.checked } },
                              }))}
                            />
                            Afficher le nombre de gîtes
                          </label>
                        ) : null}
                        {catalogWidget.id === "revenue" ? (
                          <label className="today-widget-setting__check">
                            <input
                              type="checkbox"
                              checked={widgetPreferences.options.revenue.showTrends}
                              onChange={(event) => updateWidgetPreferences((current) => ({
                                ...current,
                                options: { ...current.options, revenue: { ...current.options.revenue, showTrends: event.target.checked } },
                              }))}
                            />
                            Afficher les tendances
                          </label>
                        ) : null}
                        {catalogWidget.id === "notification_archive" ? (
                          <label className="today-widget-setting__range">
                            <span>Conserver {formatNotificationDayLabel(notificationSliderValue)}</span>
                            <input
                              type="range"
                              min={1}
                              max={5}
                              step={1}
                              value={notificationSliderValue}
                              onChange={(event) => setNotificationSliderValue(Number(event.target.value))}
                              onPointerUp={() => commitNotificationDayCount(notificationSliderValue)}
                              onBlur={() => commitNotificationDayCount(notificationSliderValue)}
                            />
                          </label>
                        ) : null}
                        {catalogWidget.id === "hours" ? <p className="today-widget-setting__hint">Les intervenants visibles se choisissent directement depuis le widget.</p> : null}
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>

            <footer className="today-widget-manager__footer">
              <div>
                <button type="button" className="secondary" onClick={() => {
                  updateWidgetPreferences(DEFAULT_TODAY_WIDGET_PREFERENCES);
                  setNotificationSliderValue(DEFAULT_TODAY_WIDGET_PREFERENCES.options.notificationArchive.dayCount);
                  commitNotificationDayCount(DEFAULT_TODAY_WIDGET_PREFERENCES.options.notificationArchive.dayCount);
                }}>Réinitialiser</button>
                <button type="button" className="secondary" onClick={() => { setWidgetManagerOpen(false); navigate("/parametres/widgets"); }}>Options avancées</button>
              </div>
              <button type="button" className="primary" onClick={() => setWidgetManagerOpen(false)}>Terminer</button>
            </footer>
          </aside>
        </div>
      ) : null}

      <section className="today-notifications-card">
        <div className="today-section-head today-section-head--notifications">
          <div>
            <div className="section-title">Centre de notifications</div>
            <div className="field-hint">{notificationSummary}</div>
          </div>
        </div>

        {!deferredOverview && deferredLoading ? (
          <div className="today-notifications-empty">Chargement des notifications et conflits iCal...</div>
        ) : notificationItems.length === 0 ? (
          <div className="today-notifications-empty">
            Aucun conflit iCal en attente ni nouvelle réservation sur cette période.
          </div>
        ) : (
          <div className="today-notifications-list">
            {notificationItems.map((item) => {
              if (item.kind === "reservation") {
                const reservation = item.reservation;
                const reservationSourceColor = getPaymentColorFromMap(getBookingSource(reservation), paymentColorMap);

                return (
                  <article
                    key={item.id}
                    className="today-notification-card today-notification-card--reservation"
                    style={{ "--today-notification-accent": reservationSourceColor } as CSSProperties}
                  >
                    <div className="today-notification-card__top">
                      <div className="today-notification-card__header">
                        <div className="today-notification-card__header-top">
                          <span className="today-notification-card__kind today-notification-card__kind--reservation">
                            Nouvelle réservation
                          </span>
                          <span className="today-notification-card__timestamp">
                            Créée le {formatDateTimeFr(reservation.created_at)}
                          </span>
                        </div>
                        <strong>{reservation.gite_nom || "Sans gîte"}</strong>
                      </div>
                    </div>

                    <div className="today-notification-card__reservation-body">
                      <div className="today-notification-card__reservation-row">
                        <strong className="today-notification-card__headline">{reservation.hote_nom || "Réservation"}</strong>
                        <div className="today-notification-card__dates">
                          {formatLongDate(reservation.date_entree)} → {formatLongDate(reservation.date_sortie)}
                        </div>
                      </div>
                    </div>

                    <div className="today-notification-card__reservation-footer">
                      <div className="today-notification-card__meta">
                        <span>
                          {reservation.nb_nuits} nuit{reservation.nb_nuits > 1 ? "s" : ""}
                        </span>
                        <span>{reservation.source_paiement || "A définir"}</span>
                        <span className="today-notification-card__metric-inline-label">Montant</span>
                        <strong className="today-notification-card__metric-inline-value">{formatEuro(reservation.prix_total)}</strong>
                      </div>
                      <button
                        type="button"
                        className="table-action"
                        onClick={() => navigate(buildReservationHref(reservation.id, reservation.gite_id, reservation.date_entree))}
                      >
                        Ouvrir
                      </button>
                    </div>
                  </article>
                );
              }

              const conflict = item.conflict;
              const current = getConflictCurrentSnapshot(conflict);
              const incoming = conflict.incoming_snapshot;
              const diffLabels = getIcalConflictDiffLabels(conflict);
              const canApplyIcal = conflict.type === "modified" && Boolean(incoming) && Boolean(conflict.reservation);

              return (
                <article key={item.id} className={`today-conflict-card today-conflict-card--${conflict.type}`}>
                  <div className="today-conflict-card__top">
                    <div className="today-conflict-card__header">
                      <span className={`today-conflict-card__kind today-conflict-card__kind--${conflict.type}`}>
                        {getIcalConflictTypeLabel(conflict.type)}
                      </span>
                      <strong>{current.gite_nom || "Sans gîte"}</strong>
                      <span>Détecté le {formatDateTimeFr(conflict.detected_at)}</span>
                    </div>

                    <div className="today-conflict-card__diffs">
                      {diffLabels.map((label) => (
                        <span key={`${conflict.id}:${label}`} className="today-conflict-card__diff-chip">
                          {label}
                        </span>
                      ))}
                    </div>
                  </div>

                  <p className="today-conflict-card__intro">{getIcalConflictIntro(conflict)}</p>

                  <div className="today-conflict-card__grid">
                    <section className="today-conflict-card__panel">
                      <span className="today-conflict-card__panel-label">Réservation actuelle</span>
                      <strong>{current.hote_nom || "Réservation"}</strong>
                      <div className="today-conflict-card__dates">
                        {formatLongDate(current.date_entree)} → {formatLongDate(current.date_sortie)}
                      </div>
                      <div className="today-conflict-card__meta">
                        <span>{current.source_paiement || "A définir"}</span>
                        {current.origin_reference ? <span>UID {current.origin_reference}</span> : null}
                      </div>
                      {current.commentaire ? <div className="today-conflict-card__note">{current.commentaire}</div> : null}
                    </section>

                    <section className="today-conflict-card__panel today-conflict-card__panel--incoming">
                      <span className="today-conflict-card__panel-label">Version iCal</span>
                      {incoming ? (
                        <>
                          <strong>{incoming.hote_nom || incoming.summary || "Événement iCal"}</strong>
                          <div className="today-conflict-card__dates">
                            {formatLongDate(incoming.date_entree)} → {formatLongDate(incoming.date_sortie)}
                          </div>
                          <div className="today-conflict-card__meta">
                            <span>{incoming.final_source || incoming.source_paiement || incoming.source_type || "iCal"}</span>
                            {incoming.summary ? <span>{incoming.summary}</span> : null}
                          </div>
                          {incoming.description ? <div className="today-conflict-card__note">{incoming.description}</div> : null}
                        </>
                      ) : (
                        <>
                          <strong>Absente du flux iCal</strong>
                          <div className="today-conflict-card__empty">
                            Aucun événement correspondant n&apos;a été retrouvé lors de la dernière synchronisation.
                          </div>
                        </>
                      )}
                    </section>
                  </div>

                  <div className="today-conflict-card__actions">
                    <button
                      type="button"
                      className="table-action table-action--neutral"
                      onClick={() => void resolveIcalConflict(conflict, "keep_reservation")}
                      disabled={resolvingConflictId === conflict.id}
                    >
                      Conserver
                    </button>
                    {conflict.type === "modified" ? (
                      <button
                        type="button"
                        className="table-action table-action--primary"
                        onClick={() => void resolveIcalConflict(conflict, "apply_ical")}
                        disabled={!canApplyIcal || resolvingConflictId === conflict.id}
                      >
                        Appliquer iCal
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="table-action table-action--danger"
                        onClick={() => void resolveIcalConflict(conflict, "delete_reservation")}
                        disabled={resolvingConflictId === conflict.id}
                      >
                        Supprimer la réservation
                      </button>
                    )}
                    <button
                      type="button"
                      className="table-action"
                      onClick={() => navigate(buildConflictReservationHref(conflict))}
                    >
                      Ouvrir
                    </button>
                  </div>
                  {icalConflictErrors[conflict.id] ? (
                    <div className="today-conflict-card__error" role="alert">
                      {icalConflictErrors[conflict.id]}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <div className="today-events-grid">
        {[
          { key: "today", title: "Aujourd'hui", events: eventsToday },
          { key: "tomorrow", title: "Demain", events: eventsTomorrow },
        ].map((group) => (
          <section key={group.key} className="today-events-card">
            <div className="today-section-head">
              <div>
                <div className="section-title">{group.title}</div>
                <div className="field-hint">{group.events.length} opération(s) à suivre</div>
              </div>
            </div>

            <div className="today-events-list">
              {group.events.length === 0 ? <div className="today-events-empty">Aucune arrivée ni départ.</div> : null}

              {group.events.map((event) => {
                const phone = getReservationPhone(event.arrivalReservation) || getReservationPhone(event.departureReservation);
                const comment =
                  event.type === "depart"
                    ? ""
                    : getReservationComment(event.arrivalReservation) || getReservationComment(event.primaryReservation);
                const airbnbUrl = getReservationAirbnbUrl(event.arrivalReservation) || getReservationAirbnbUrl(event.departureReservation);
                const eventColor = event.source
                  ? getPaymentColorFromMap(event.source, paymentColorMap)
                  : getGiteColor(event.primaryReservation.gite);
                const phoneHref = buildTelephoneHref(phone);
                const smsHref = buildSmsHref(phone);

                return (
                  <article
                    key={event.id}
                    className={["today-event-card", `today-event-card--${event.type}`].join(" ")}
                    style={{ "--today-event-accent": eventColor } as CSSProperties}
                  >
                    <div className="today-event-card__toggle" aria-hidden="true">
                      <span className="today-event-card__toggle-prefix">
                        {event.gitePrefix.trim().slice(0, 2).toUpperCase() || event.giteName.trim().slice(0, 1).toUpperCase()}
                      </span>
                      <span className="today-event-card__toggle-icon">{getEventIcon(event.type)}</span>
                    </div>

                    <div className="today-event-card__body" {...getMobileCardActionProps(event)}>
                      <div className="today-event-card__topline">
                        <span className="today-event-card__gite">{event.giteName}</span>
                        <span className="today-event-card__pill">{getMarkerVariantLabel(event.type)}</span>
                      </div>

                      <div className="today-event-card__headline">{getEventSummaryLabel(event)}</div>
                      <div className="today-event-card__date">{getEventDateLabel(event.dateIso)}</div>

                      {event.type === "both" ? (
                        <div className="today-event-card__swap">
                          <span>Départ: {getReservationGuestName(event.departureReservation)}</span>
                          <span>Arrivée: {getReservationGuestName(event.arrivalReservation)}</span>
                        </div>
                      ) : null}

                      {comment ? <div className="today-event-card__comment">{comment}</div> : null}
                    </div>

                    <div className="today-event-card__aside" {...getMobileCardActionProps(event)}>
                      <div className="today-event-card__meta">
                        <span>{event.source ? bookingSources.label(event.source) : "À préciser"}</span>
                        <span>{event.primaryReservation.nb_adultes} adulte(s)</span>
                      </div>

                      {!usesViewportScroll ? (
                        <div className="today-event-card__actions">
                        {airbnbUrl ? (
                          <a href={airbnbUrl} target="_blank" rel="noreferrer" className="table-action table-action--neutral">
                            Airbnb
                          </a>
                        ) : null}
                        {phoneHref ? (
                          <a href={phoneHref} className="table-action table-action--icon" aria-label="Appeler">
                            <PhoneIcon />
                          </a>
                        ) : null}
                        {smsHref ? (
                          <a href={smsHref} className="table-action table-action--icon" aria-label="Envoyer un SMS">
                            <SmsIcon />
                          </a>
                        ) : null}
                        </div>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {error ? <div className="note">{error}</div> : null}

      {!usesViewportScroll && desktopActionEvent ? (
        <TodayReservationDetailsDrawer
          key={desktopActionEvent.id}
          reservations={[
            ...(desktopActionEvent.departureReservation ? [{ label: "Départ", reservation: desktopActionEvent.departureReservation }] : []),
            ...(desktopActionEvent.arrivalReservation ? [{ label: "Arrivée", reservation: desktopActionEvent.arrivalReservation }] : []),
          ]}
          initialReservationId={desktopActionEvent.primaryReservation.id}
          onClose={() => setDesktopActionEvent(null)}
          onOpenReservation={(reservation) => navigate(buildReservationHref(reservation.id, reservation.gite_id, reservation.date_entree))}
          onSaved={(updated) => {
            setPrimaryOverview((current) => current ? {
              ...current, reservations: current.reservations.map((item) => item.id === updated.id ? updated : item),
            } : current);
            setDesktopActionEvent((current) => current ? {
              ...current,
              primaryReservation: current.primaryReservation.id === updated.id ? updated : current.primaryReservation,
              arrivalReservation: current.arrivalReservation?.id === updated.id ? updated : current.arrivalReservation,
              departureReservation: current.departureReservation?.id === updated.id ? updated : current.departureReservation,
            } : current);
            void loadData({ preserveContent: true });
          }}
        />
      ) : null}

      {usesViewportScroll && mobileActionState?.mode === "rotation-choice" && mobileActionEvent ? (
        <MobileReservationActionsBar
          open
          mode="rotation-choice"
          title={mobileActionEvent.giteName}
          subtitle={getEventDateLabel(mobileActionEvent.dateIso)}
          onClose={closeMobileReservationActions}
          onSelectArrival={() => {
            if (!mobileActionEvent.arrivalReservation) return;
            setSourcePickerReservationId(null);
            setMobileActionState({
              mode: "actions",
              reservationId: mobileActionEvent.arrivalReservation.id,
              cleaningCheckOccurrence: "arrival",
            });
          }}
          onSelectDeparture={() => {
            if (!mobileActionEvent.departureReservation) return;
            setSourcePickerReservationId(null);
            setMobileActionState({
              mode: "actions",
              reservationId: mobileActionEvent.departureReservation.id,
              cleaningCheckOccurrence: "departure",
            });
          }}
          arrivalLabel={`Arrivée · ${getReservationGuestName(mobileActionEvent.arrivalReservation)}`}
          departureLabel={`Départ · ${getReservationGuestName(mobileActionEvent.departureReservation)}`}
          arrivalStyle={{
            backgroundColor: getPaymentColorFromMap(getBookingSource(mobileActionEvent.arrivalReservation ?? {}), paymentColorMap),
            color: getPaymentTextColorFromMap(getBookingSource(mobileActionEvent.arrivalReservation ?? {}), paymentColorMap),
          }}
          departureStyle={{
            backgroundColor: getPaymentColorFromMap(getBookingSource(mobileActionEvent.departureReservation ?? {}), paymentColorMap),
            color: getPaymentTextColorFromMap(getBookingSource(mobileActionEvent.departureReservation ?? {}), paymentColorMap),
          }}
          arrivalOptionBadges={getReservationOptionBadges(mobileActionEvent.arrivalReservation?.options)}
          departureOptionBadges={getReservationOptionBadges(mobileActionEvent.departureReservation?.options)}
        />
      ) : null}

      {usesViewportScroll && mobileActionReservation ? (
        <MobileReservationInfoDrawer
          open
          title={getReservationGuestName(mobileActionReservation)}
          reservation={{ ...mobileActionReservation,
            ...(mobilePaymentDetails?.id === mobileActionReservation.id && mobilePaymentDetails.reservation ? {
              payment_tracking: mobilePaymentDetails.reservation.payment_tracking,
              booking_source: mobilePaymentDetails.reservation.booking_source,
              linked_contract: mobilePaymentDetails.reservation.linked_contract,
              online_payment: mobilePaymentDetails.reservation.online_payment,
              telephone: mobilePaymentDetails.reservation.telephone,
              email: mobilePaymentDetails.reservation.email,
              options: mobilePaymentDetails.reservation.options,
            } : {}),
          }}
          paymentLoading={currentUser?.permissions.canViewAmounts !== false &&
            (mobilePaymentDetails?.id !== mobileActionReservation.id || (!mobilePaymentDetails.reservation && !mobilePaymentDetails.error))}
          paymentError={mobilePaymentDetails?.id === mobileActionReservation.id ? mobilePaymentDetails.error : null}
          giteId={mobileActionReservation.gite_id}
          giteName={mobileActionReservation.gite?.nom}
          onTasksChanged={(summary) => {
            if (mobileActionReservation.gite_id) updateGiteTaskSummary(mobileActionReservation.gite_id, summary);
          }}
          onToggleSource={() => {
            setSourceUpdateError(null);
            setSourcePickerReservationId((current) => current === mobileActionReservation.id ? null : mobileActionReservation.id);
          }}
          onClose={closeMobileReservationActions}
          onEdit={() => openMobileReservationEditPage(mobileActionReservation)}
          sourcePicker={
            sourcePickerReservationId === mobileActionReservation.id
              ? {
                  label: "Origine de la réservation",
                  value: getBookingSource(mobileActionReservation),
                  options: bookingSources.options(getBookingSource(mobileActionReservation)).map(({ key }) => key),
                  optionLabel: bookingSources.label,
                  busy: sourceUpdating,
                  error: sourceUpdateError,
                  onChange: (source) => {
                    void updateMobileReservationSource(mobileActionReservation, source);
                  },
                }
              : undefined
          }
        />
      ) : null}
    </div>
  );
};

export default TodayPage;
