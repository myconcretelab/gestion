import { useBookingSourceOptions } from "../utils/bookingSourceOptions";
import MonthTimelineEdge from "./shared/MonthTimelineEdge";
import { mergeTimelineRows, monthKey, monthKeyForDate, monthParts, monthsInRange, timelineMonthIsValid, timelineToday, type MonthRange } from "../utils/monthTimeline";
import { useMonthTimeline } from "../utils/useMonthTimeline";
import { useTimelineSchoolHolidays } from "../utils/useTimelineSchoolHolidays";
import { getBookingSource, type ReservationPaymentTracking } from "@contrats/shared";
import { reservationPaymentChanged } from "./shared/ReservationPaymentsEditor";
import MobileReservationInfoDrawer from "./shared/MobileReservationInfoDrawer";
import DesktopReservationDialog from "./shared/DesktopReservationDialog";
import { GiteTasksButton } from "./shared/GiteTasksDrawer";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { apiFetch, isApiError } from "../utils/api";
import { formatEuro } from "../utils/format";
import { getGiteColor } from "../utils/giteColors";
import {
  DEFAULT_PAYMENT_SOURCE_COLORS,
  buildPaymentColorMap,
  getPaymentColorFromMap,
  getPaymentTextColorFromMap,
} from "../utils/paymentColors";
import { buildSchoolHolidayDateSet } from "../utils/schoolHolidays";
import { getReservationMonthlyAmountsForMonth } from "../utils/reservationMonthlyAmounts";
import ReservationContractIcon from "./shared/ReservationContractIcon";
import GiteTabs from "./shared/GiteTabs";
import {
  buildCalendarReservationReturnHref,
  buildMobileReservationEditorHref,
} from "./shared/mobileReservationEditor";
import type { Contrat, Gite, Reservation } from "../utils/types";

const MONTHS = [
  "Janvier",
  "Février",
  "Mars",
  "Avril",
  "Mai",
  "Juin",
  "Juillet",
  "Août",
  "Septembre",
  "Octobre",
  "Novembre",
  "Décembre",
] as const;

const WEEKDAYS = [
  { full: "lun.", short: "L" },
  { full: "mar.", short: "M" },
  { full: "mer.", short: "M" },
  { full: "jeu.", short: "J" },
  { full: "ven.", short: "V" },
  { full: "sam.", short: "S" },
  { full: "dim.", short: "D" },
] as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const MOBILE_CALENDAR_BREAKPOINT = 760;
const DEFAULT_MONTH_SCROLL_OFFSET = 104;
const DEFAULT_DAY_SCROLL_OFFSET = 76;
const DEFAULT_MOBILE_TOPBAR_OFFSET = 56;
const RENDERED_MONTH_RADIUS = 2;

const CrownIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M5 18 3.5 8.75l4.4 3.35L12 5.5l4.1 6.6 4.4-3.35L19 18H5Z" />
    <path d="M6 20h12" />
  </svg>
);

type CalendarDay = {
  isoDate: string;
  dayNumber: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  isPast: boolean;
  isSchoolHoliday: boolean;
  isOccupied: boolean;
  isConnectedToPrevious: boolean;
  isConnectedToNext: boolean;
};

type CalendarWeekSegment = {
  id: string;
  startColumn: number;
  endColumn: number;
  label: string;
  showLabel: boolean;
  isPast: boolean;
  continuesFromPreviousWeek: boolean;
  continuesToNextWeek: boolean;
  isDepartureMarker: boolean;
  reservation: CalendarReservation;
};

type CalendarWeek = {
  index: number;
  days: CalendarDay[];
  segments: CalendarWeekSegment[];
};

type CalendarMonthData = {
  index: number;
  year: number;
  monthNumber: number;
  title: string;
  subtitle: string;
  daysInMonth: number;
  reservations: CalendarReservation[];
  weeks: CalendarWeek[];
  occupiedNights: number;
  occupancyRate: number;
  revenueTotal: number;
};

type HoveredReservationState = {
  reservationId: string;
  monthIndex: number;
  weekIndex: number;
  segmentKey: string;
} | null;

type SelectedDateRange = {
  monthIndex: number;
  startIso: string;
  endIso: string;
} | null;

type CalendarGite = Pick<Gite, "id" | "nom" | "prefixe_contrat" | "ordre">;

type CalendarReservation = Pick<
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
  booking_options?: Array<Pick<CalendarReservation, "id" | "gite_id" | "hote_nom" | "date_entree" | "date_sortie" | "nb_nuits" | "nb_adultes"> & {
    hold_expires_at: string;
  }>;
};

type PendingCalendarScrollTarget =
  | { kind: "month"; value: number }
  | { kind: "date"; value: string };

type FloatingPopoverLayout = {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
} | null;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const round2 = (value: number) => Math.round(value * 100) / 100;
const formatRoundedEuro = (value: number | string) =>
  new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(
    Number(value ?? 0)
  );

const parseIsoDate = (value: string) => {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
};

const toIsoDate = (value: Date) => value.toISOString().slice(0, 10);

const addUtcDays = (value: Date, days: number) => new Date(value.getTime() + days * DAY_MS);

const haveSharedReservationId = (leftIds: string[] | undefined, rightIds: string[] | undefined) => {
  if (!leftIds?.length || !rightIds?.length) return false;
  return leftIds.some((id) => rightIds.includes(id));
};

const formatShortDate = (value: string) =>
  parseIsoDate(value).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

const hasLinkedContract = (reservation: CalendarReservation | null | undefined) =>
  Boolean(reservation?.linked_contract || reservation?.has_linked_contract);



const formatLongDate = (value: string) =>
  parseIsoDate(value).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

const overlapsRange = (reservation: CalendarReservation, from: Date, to: Date) =>
  parseIsoDate(reservation.date_entree) < to && parseIsoDate(reservation.date_sortie) > from;

const getReservationOverlapNights = (reservation: CalendarReservation, from: Date, to: Date) => {
  const entry = parseIsoDate(reservation.date_entree);
  const exit = parseIsoDate(reservation.date_sortie);
  const overlapStart = Math.max(entry.getTime(), from.getTime());
  const overlapEnd = Math.min(exit.getTime(), to.getTime());
  return overlapEnd > overlapStart ? Math.round((overlapEnd - overlapStart) / DAY_MS) : 0;
};

const getReservationDisplayLabel = (reservation: CalendarReservation) =>
  (reservation.optionExpiresAt ? "En option · " : "") + reservation.hote_nom;

const hexToRgba = (hex: string, alpha: number) => {
  const sanitized = hex.replace("#", "");
  const normalized =
    sanitized.length === 3
      ? sanitized
          .split("")
          .map((char) => `${char}${char}`)
          .join("")
      : sanitized;

  if (!/^[0-9a-f]{6}$/i.test(normalized)) {
    return `rgba(255, 90, 95, ${alpha})`;
  }

  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

const getContainerScrollTargetTop = (container: HTMLElement, target: HTMLElement, offset: number) =>
  Math.max(target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - offset, 0);

const getViewportScrollTop = () => window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;

const getViewportScrollTargetTop = (target: HTMLElement, offset: number) =>
  Math.max(target.getBoundingClientRect().top + getViewportScrollTop() - offset, 0);

const getCalendarMonthHeaderHeight = (target: HTMLElement) => {
  const monthSection = target.closest(".calendar-month-section");
  if (!(monthSection instanceof HTMLElement)) return 0;

  const header = monthSection.querySelector(".calendar-month-section__header");
  return header instanceof HTMLElement ? Math.round(header.getBoundingClientRect().height) : 0;
};

const buildCalendarMonthData = ({
  year,
  monthIndex,
  displayIndex = monthIndex,
  reservations,
  schoolHolidayDates,
  todayDate,
  todayIso,
}: {
  year: number;
  monthIndex: number;
  displayIndex?: number;
  reservations: CalendarReservation[];
  schoolHolidayDates: ReadonlySet<string>;
  todayDate: Date;
  todayIso: string;
}): CalendarMonthData => {
  const monthNumber = monthIndex + 1;
  const monthStart = new Date(Date.UTC(year, monthIndex, 1));
  const monthEnd = new Date(Date.UTC(year, monthIndex + 1, 1));
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const leadingEmptyDays = (monthStart.getUTCDay() + 6) % 7;
  const gridStart = addUtcDays(monthStart, -leadingEmptyDays);
  const monthReservations = reservations.filter((reservation) => overlapsRange(reservation, monthStart, monthEnd));

  const reservationIdsByDay = new Map<string, string[]>();
  for (const reservation of monthReservations) {
    const start = new Date(Math.max(parseIsoDate(reservation.date_entree).getTime(), monthStart.getTime()));
    const end = new Date(Math.min(parseIsoDate(reservation.date_sortie).getTime(), monthEnd.getTime()));

    for (let cursor = start; cursor < end; cursor = addUtcDays(cursor, 1)) {
      const isoDate = toIsoDate(cursor);
      const ids = reservationIdsByDay.get(isoDate);
      if (ids) ids.push(reservation.id);
      else reservationIdsByDay.set(isoDate, [reservation.id]);
    }
  }

  const calendarDays = Array.from({ length: 42 }, (_, index) => {
    const date = addUtcDays(gridStart, index);
    const isoDate = toIsoDate(date);
    const isCurrentMonth = date.getUTCMonth() === monthStart.getUTCMonth();
    const currentReservationIds = reservationIdsByDay.get(isoDate);
    const isOccupied = (currentReservationIds?.length ?? 0) > 0;
    const previousDate = index % 7 === 0 ? null : addUtcDays(date, -1);
    const nextDate = index % 7 === 6 ? null : addUtcDays(date, 1);
    const previousReservationIds = previousDate ? reservationIdsByDay.get(toIsoDate(previousDate)) : undefined;
    const nextReservationIds = nextDate ? reservationIdsByDay.get(toIsoDate(nextDate)) : undefined;
    const isConnectedToPrevious =
      isCurrentMonth &&
      isOccupied &&
      previousDate !== null &&
      previousDate.getUTCMonth() === monthStart.getUTCMonth() &&
      haveSharedReservationId(currentReservationIds, previousReservationIds);
    const isConnectedToNext =
      isCurrentMonth &&
      isOccupied &&
      nextDate !== null &&
      nextDate.getUTCMonth() === monthStart.getUTCMonth() &&
      haveSharedReservationId(currentReservationIds, nextReservationIds);

    return {
      isoDate,
      dayNumber: date.getUTCDate(),
      isCurrentMonth,
      isToday: isoDate === todayIso,
      isPast: date.getTime() < todayDate.getTime(),
      isSchoolHoliday: isCurrentMonth && schoolHolidayDates.has(isoDate),
      isOccupied,
      isConnectedToPrevious,
      isConnectedToNext,
    } satisfies CalendarDay;
  });

  const segmentsByWeek = new Map<number, CalendarWeekSegment[]>();
  for (const reservation of monthReservations) {
    const actualReservationStart = parseIsoDate(reservation.date_entree);
    const actualReservationEnd = parseIsoDate(reservation.date_sortie);
    const reservationStart = new Date(Math.max(actualReservationStart.getTime(), monthStart.getTime()));
    const reservationEnd = new Date(Math.min(actualReservationEnd.getTime(), monthEnd.getTime()));
    const reservationEndOffset = Math.floor((reservationEnd.getTime() - gridStart.getTime()) / DAY_MS);
    const reservationEndColumn = (reservationEndOffset % 7) + 1;
    const endsAtNextWeekStart =
      reservationEnd.getTime() > reservationStart.getTime() &&
      reservationEnd.getTime() > monthStart.getTime() &&
      reservationEnd.getTime() < monthEnd.getTime() &&
      reservationEndColumn === 1;

    for (let cursor = reservationStart; cursor < reservationEnd; ) {
      const dayOffset = Math.floor((cursor.getTime() - gridStart.getTime()) / DAY_MS);
      const weekIndex = Math.floor(dayOffset / 7);
      const weekEnd = addUtcDays(gridStart, weekIndex * 7 + 7);
      const segmentEndExclusive = new Date(Math.min(reservationEnd.getTime(), weekEnd.getTime()));
      const segments = segmentsByWeek.get(weekIndex) ?? [];
      const segmentPoints = [cursor, segmentEndExclusive];

      for (let pointIndex = 0; pointIndex < segmentPoints.length - 1; pointIndex += 1) {
        const partStart = segmentPoints[pointIndex];
        const partEndExclusive = segmentPoints[pointIndex + 1];
        const segmentLastDay = addUtcDays(partEndExclusive, -1);
        const startColumn = (Math.floor((partStart.getTime() - gridStart.getTime()) / DAY_MS) % 7) + 1;
        const endColumn = (Math.floor((segmentLastDay.getTime() - gridStart.getTime()) / DAY_MS) % 7) + 1;

        segments.push({
          id: reservation.id,
          startColumn,
          endColumn,
          label: getReservationDisplayLabel(reservation),
          showLabel: partStart.getTime() === reservationStart.getTime() || (pointIndex === 0 && cursor.getTime() > reservationStart.getTime()),
          isPast: partEndExclusive.getTime() <= todayDate.getTime(),
          continuesFromPreviousWeek: actualReservationStart.getTime() < partStart.getTime(),
          continuesToNextWeek: actualReservationEnd.getTime() > partEndExclusive.getTime() || endsAtNextWeekStart,
          isDepartureMarker: false,
          reservation,
        });
      }

      segmentsByWeek.set(weekIndex, segments);
      cursor = segmentEndExclusive;
    }

    if (endsAtNextWeekStart) {
      const departureWeekIndex = Math.floor(reservationEndOffset / 7);
      const departureSegments = segmentsByWeek.get(departureWeekIndex) ?? [];
      departureSegments.push({
        id: `${reservation.id}-departure`,
        startColumn: reservationEndColumn,
        endColumn: reservationEndColumn,
        label: "",
        showLabel: false,
        isPast: reservationEnd.getTime() <= todayDate.getTime(),
        continuesFromPreviousWeek: true,
        continuesToNextWeek: false,
        isDepartureMarker: true,
        reservation,
      });
      segmentsByWeek.set(departureWeekIndex, departureSegments);
    }
  }

  const weeks = Array.from({ length: 6 }, (_, index) => ({
    index,
    days: calendarDays.slice(index * 7, index * 7 + 7),
    segments: segmentsByWeek.get(index) ?? [],
  }));

  while (weeks.length > 0) {
    const lastWeek = weeks[weeks.length - 1];
    if (lastWeek.days.some((day) => day.isCurrentMonth) || lastWeek.segments.length > 0) {
      break;
    }
    weeks.pop();
  }

  const confirmedReservations = monthReservations.filter((reservation) => !reservation.optionExpiresAt);
  const occupiedNights = confirmedReservations.reduce((sum, reservation) => sum + getReservationOverlapNights(reservation, monthStart, monthEnd), 0);
  const occupancyRate = daysInMonth > 0 ? occupiedNights / daysInMonth : 0;
  const revenueTotal = round2(
    confirmedReservations.reduce(
      (sum, reservation) =>
        sum + getReservationMonthlyAmountsForMonth(reservation, year, monthNumber).total,
      0
    )
  );

  return {
    index: displayIndex,
    year,
    monthNumber,
    title: `${MONTHS[monthIndex]} ${year}`,
    subtitle: MONTHS[monthIndex],
    daysInMonth,
    reservations: confirmedReservations,
    weeks,
    occupiedNights,
    occupancyRate,
    revenueTotal,
  };
};

const CalendrierPage = () => {
  const bookingSources = useBookingSourceOptions();
  const now = timelineToday();
  const location = useLocation();
  const navigate = useNavigate();
  const currentYear = now.getUTCFullYear();
  const currentKey = monthKeyForDate(now);
  const calendarParams = new URLSearchParams(location.search);
  const linkedYear = Number(calendarParams.get("year") ?? currentYear);
  const linkedMonth = Number(calendarParams.get("month") ?? now.getUTCMonth() + 1);
  const validLink = Number.isInteger(linkedYear) && Number.isInteger(linkedMonth) && linkedMonth >= 1 && linkedMonth <= 12 &&
    timelineMonthIsValid(monthKey(linkedYear, linkedMonth));
  const locationMonth = validLink ? monthKey(linkedYear, linkedMonth) : currentKey;
  const hasPeriodLink = validLink && (calendarParams.has("year") || calendarParams.has("month"));
  const todayIso = toIsoDate(new Date(Date.UTC(currentYear, now.getUTCMonth(), now.getUTCDate())));

  const [gites, setGites] = useState<CalendarGite[]>([]);
  const [reservations, setReservations] = useState<CalendarReservation[]>([]);
  const [reservationDetailsById, setReservationDetailsById] = useState<Record<string, Partial<CalendarReservation>>>({});
  const [reservationDetailsLoadingById, setReservationDetailsLoadingById] = useState<Record<string, boolean>>({});
  const [selectedGiteId, setSelectedGiteId] = useState("");
  const [sourceColors, setSourceColors] = useState<Record<string, string>>(DEFAULT_PAYMENT_SOURCE_COLORS);
  const [activeMonthIndex, setActiveMonthIndex] = useState(locationMonth);
  const [hoveredReservation, setHoveredReservation] = useState<HoveredReservationState>(null);
  const [floatingPopoverLayout, setFloatingPopoverLayout] = useState<FloatingPopoverLayout>(null);
  const [selectedDateRange, setSelectedDateRange] = useState<SelectedDateRange>(null);
  const [mobileActionReservationId, setMobileActionReservationId] = useState<string | null>(null);
  const [desktopReservation, setDesktopReservation] = useState<CalendarReservation | null>(null);
  const [sourcePickerReservationId, setSourcePickerReservationId] = useState<string | null>(null);
  const [sourceUpdating, setSourceUpdating] = useState(false);
  const [sourceUpdateError, setSourceUpdateError] = useState<string | null>(null);
  const [balanceStatusUpdatingByContractId, setBalanceStatusUpdatingByContractId] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [usesViewportScroll, setUsesViewportScroll] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(`(max-width: ${MOBILE_CALENDAR_BREAKPOINT}px)`).matches
      : false
  );
  const [viewportStickyOffsets, setViewportStickyOffsets] = useState({
    topbar: DEFAULT_MOBILE_TOPBAR_OFFSET,
    hero: 0,
    weekdays: 0,
  });

  const heroRef = useRef<HTMLElement | null>(null);
  const boardScrollRef = useRef<HTMLDivElement | null>(null);
  const monthListRef = useRef<HTMLDivElement | null>(null);
  const weekdaysRef = useRef<HTMLDivElement | null>(null);
  const monthSectionRefs = useRef<Record<number, HTMLElement | null>>({});
  const dayRefs = useRef<Record<string, HTMLElement | null>>({});
  const segmentRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [pendingScrollTarget, setPendingScrollTarget] = useState<PendingCalendarScrollTarget | null>(
    hasPeriodLink ? { kind: "month", value: locationMonth } : { kind: "date", value: todayIso },
  );
  const appliedLocationKey = useRef(location.key);

  const closeMobileReservationActions = () => {
    setMobileActionReservationId(null);
    setSourcePickerReservationId(null);
    setSourceUpdateError(null);
  };

  const loadCalendarMonths = async (batch: MonthRange, mode: "replace" | "extend" | "refresh", signal: AbortSignal) => {
    const { year, month } = monthParts(batch.first);
    const months = batch.last - batch.first + 1;
    const payload = await apiFetch<CalendarPrimaryPayload>(
      `/reservations/calendar?year=${year}&startMonth=${month}&months=${months}`, { signal },
    );
    if (signal.aborted) return;
    setGites(payload.gites);
    const bookingOptions: CalendarReservation[] = (payload.booking_options ?? []).map((option) => ({
      ...option,
      id: "option:" + option.id,
      optionExpiresAt: option.hold_expires_at,
      prix_total: 0,
      frais_optionnels_montant: 0,
      frais_optionnels_declares: false,
      source_paiement: null,
    }));
    const rows = [...payload.reservations, ...bookingOptions];
    setReservations((previous) => mode === "extend" ? mergeTimelineRows(previous, rows) : rows);
    setSourceColors(payload.source_colors ?? DEFAULT_PAYMENT_SOURCE_COLORS);
    setSelectedGiteId((previous) => previous || payload.gites[0]?.id || "");
  };
  const timeline = useMonthTimeline({
    initialMonth: locationMonth,
    monthsBefore: 3,
    loadMonths: loadCalendarMonths,
    listRef: monthListRef,
    autoPaging: pendingScrollTarget === null,
    scrollRef: usesViewportScroll ? undefined : boardScrollRef,
    stickyOffset: viewportStickyOffsets.weekdays + (usesViewportScroll ? viewportStickyOffsets.topbar + viewportStickyOffsets.hero : 0),
  });
  useEffect(() => {
    const nextExpiration = reservations.reduce((soonest, item) =>
      item.optionExpiresAt ? Math.min(soonest, +new Date(item.optionExpiresAt)) : soonest, Infinity);
    if (!Number.isFinite(nextExpiration)) return;
    const timer = window.setTimeout(() => {
      setReservations((current) => current.filter((item) => !item.optionExpiresAt || +new Date(item.optionExpiresAt) > Date.now()));
    }, Math.min(Math.max(0, nextExpiration - Date.now() + 1), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [reservations]);

  const loading = !timeline.range && timeline.busy;
  const openTimeline = timeline.open;
  const jumpTo = useCallback(async (target: PendingCalendarScrollTarget) => {
    const key = target.kind === "month" ? target.value : monthKeyForDate(parseIsoDate(target.value));
    if (await openTimeline(key)) setPendingScrollTarget(target);
  }, [openTimeline]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia(`(max-width: ${MOBILE_CALENDAR_BREAKPOINT}px)`);
    const updateScrollMode = (matches: boolean) => {
      setUsesViewportScroll((current) => (current === matches ? current : matches));
    };

    updateScrollMode(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      updateScrollMode(event.matches);
    };

    const mediaQueryWithLegacyApi = mediaQuery as MediaQueryList & {
      addListener?: (callback: (event: MediaQueryListEvent) => void) => void;
      removeListener?: (callback: (event: MediaQueryListEvent) => void) => void;
    };

    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleChange);
    } else {
      mediaQueryWithLegacyApi.addListener?.(handleChange);
    }

    return () => {
      if (typeof mediaQuery.addEventListener === "function") {
        mediaQuery.removeEventListener("change", handleChange);
        return;
      }
      mediaQueryWithLegacyApi.removeListener?.(handleChange);
    };
  }, []);

  useEffect(() => {
    if (loading || error || !gites.length) return;

    const heroNode = heroRef.current;
    const weekdaysNode = weekdaysRef.current;
    const topbarNode = document.querySelector(".topbar");
    if (!heroNode || !weekdaysNode) return;

    let frameId = 0;

    const updateStickyOffsets = () => {
      const nextTopbar = Math.round(topbarNode?.getBoundingClientRect().height ?? DEFAULT_MOBILE_TOPBAR_OFFSET);
      const nextHero = Math.round(heroNode.getBoundingClientRect().height);
      const nextWeekdays = Math.round(weekdaysNode?.getBoundingClientRect().height ?? 0);

      setViewportStickyOffsets((current) => {
        if (current.topbar === nextTopbar && current.hero === nextHero && current.weekdays === nextWeekdays) {
          return current;
        }

        return {
          topbar: nextTopbar,
          hero: nextHero,
          weekdays: nextWeekdays,
        };
      });
    };

    frameId = window.requestAnimationFrame(updateStickyOffsets);

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateStickyOffsets, { passive: true });

      return () => {
        if (frameId) {
          window.cancelAnimationFrame(frameId);
        }
        window.removeEventListener("resize", updateStickyOffsets);
      };
    }

    const resizeObserver = new ResizeObserver(() => {
      updateStickyOffsets();
    });

    resizeObserver.observe(heroNode);
    if (topbarNode instanceof HTMLElement) {
      resizeObserver.observe(topbarNode);
    }
    if (weekdaysNode instanceof HTMLElement) {
      resizeObserver.observe(weekdaysNode);
    }
    window.addEventListener("resize", updateStickyOffsets, { passive: true });

    return () => {
      if (frameId) {
        window.cancelAnimationFrame(frameId);
      }
      resizeObserver.disconnect();
      window.removeEventListener("resize", updateStickyOffsets);
    };
  }, [error, gites.length, loading, usesViewportScroll]);

  useEffect(() => {
    if (!gites.length) {
      if (selectedGiteId) setSelectedGiteId("");
      return;
    }

    if (!gites.some((gite) => gite.id === selectedGiteId)) {
      setSelectedGiteId(gites[0]?.id ?? "");
    }
  }, [gites, selectedGiteId]);

  useEffect(() => {
    const nextGiteId = new URLSearchParams(location.search).get("gite");
    if (nextGiteId && gites.some((gite) => gite.id === nextGiteId)) setSelectedGiteId(nextGiteId);
  }, [gites, location.search]);

  useEffect(() => {
    if (appliedLocationKey.current === location.key) return;
    appliedLocationKey.current = location.key;
    void jumpTo(hasPeriodLink ? { kind: "month", value: locationMonth } : { kind: "date", value: todayIso });
  }, [hasPeriodLink, jumpTo, location.key, locationMonth, todayIso]);

  useEffect(() => {
    setHoveredReservation(null);
    setSelectedDateRange(null);
    closeMobileReservationActions();
  }, [selectedGiteId]);

  const markLinkedContractBalancePaid = useCallback(async (reservation: CalendarReservation) => {
    const linkedContract = reservation.linked_contract;
    if (!linkedContract || linkedContract.statut_paiement_solde === "regle") return;

    setBalanceStatusUpdatingByContractId((previous) => ({
      ...previous,
      [linkedContract.id]: true,
    }));

    try {
      const updated = await apiFetch<Contrat>(`/contracts/${linkedContract.id}/solde`, {
        method: "PATCH",
        json: { statut_paiement_solde: "regle" },
      });

      setReservationDetailsById((previous) => {
        const currentDetails = previous[reservation.id];
        if (!currentDetails?.linked_contract || currentDetails.linked_contract.id !== updated.id) {
          return previous;
        }

        return {
          ...previous,
          [reservation.id]: {
            ...currentDetails,
            linked_contract: {
              ...currentDetails.linked_contract,
              statut_paiement_solde: updated.statut_paiement_solde,
              solde_montant: updated.solde_montant,
            },
          },
        };
      });
      setError(null);
    } catch (err) {
      if (isApiError(err)) setError(err.message);
      else setError("Impossible d'enregistrer le paiement du restant dû.");
    } finally {
      setBalanceStatusUpdatingByContractId((previous) => {
        const next = { ...previous };
        delete next[linkedContract.id];
        return next;
      });
    }
  }, []);

  const updateMobileReservationSource = async (
    reservation: CalendarReservation,
    source: string
  ) => {
    if (source === getBookingSource(reservation)) return;

    setSourceUpdating(true);
    setSourceUpdateError(null);
    try {
      const updated = await apiFetch<{ id: string; booking_source: string }>(`/reservations/${reservation.id}/booking-source`, {
        method: "PATCH",
        json: { booking_source: source },
      });
      setReservations((previous) =>
        previous.map((item) =>
          item.id === updated.id ? { ...item, booking_source: updated.booking_source } : item
        )
      );
      setReservationDetailsById((previous) => ({
        ...previous,
        [reservation.id]: {
          ...previous[reservation.id],
          booking_source: updated.booking_source,
        },
      }));
      setSourcePickerReservationId(null);
      setError(null);
    } catch (err) {
      setSourceUpdateError(
        isApiError(err) ? err.message : "Impossible de modifier la source de la réservation."
      );
    } finally {
      setSourceUpdating(false);
    }
  };

  const selectedGite = useMemo(() => gites.find((gite) => gite.id === selectedGiteId) ?? null, [gites, selectedGiteId]);
  const calendarGiteTabItems = useMemo(() => gites.map((gite) => ({ id: gite.id, label: gite.nom })), [gites]);
  const giteOrderById = useMemo(() => {
    const map = new Map<string, number>();
    gites.forEach((gite, index) => {
      map.set(gite.id, typeof gite.ordre === "number" ? gite.ordre : index + 1);
    });
    return map;
  }, [gites]);
  const paymentColorMap = useMemo(() => buildPaymentColorMap(sourceColors), [sourceColors]);
  const accentColor = selectedGite ? getGiteColor(selectedGite) : "#ff5a5f";
  const todayDate = useMemo(() => parseIsoDate(todayIso), [todayIso]);
  const calendarMonthSpecs = useMemo(() => timeline.range ? monthsInRange(timeline.range).map((index) => {
    const { year, month } = monthParts(index);
    return { index, year, monthIndex: month - 1, monthNumber: month };
  }) : [], [timeline.range]);
  const monthBoundaries = useMemo(
    () => calendarMonthSpecs.map((month) => ({
      ...month,
      key: `${month.year}-${month.monthNumber}`,
      monthStart: new Date(Date.UTC(month.year, month.monthIndex, 1)),
      monthEnd: new Date(Date.UTC(month.year, month.monthIndex + 1, 1)),
      daysInMonth: new Date(Date.UTC(month.year, month.monthIndex + 1, 0)).getUTCDate(),
    })),
    [calendarMonthSpecs]
  );
  const selectedRangeExitIso = useMemo(() => (selectedDateRange ? selectedDateRange.endIso : ""), [selectedDateRange]);
  const selectedRangeNights = useMemo(() => {
    if (!selectedDateRange || !selectedRangeExitIso) return 0;
    return Math.round((parseIsoDate(selectedRangeExitIso).getTime() - parseIsoDate(selectedDateRange.startIso).getTime()) / DAY_MS);
  }, [selectedDateRange, selectedRangeExitIso]);
  const selectedRangeSummary = useMemo(() => {
    if (!selectedDateRange || !selectedRangeExitIso) return "";
    return `${formatLongDate(selectedDateRange.startIso)} → ${formatLongDate(selectedRangeExitIso)}`;
  }, [selectedDateRange, selectedRangeExitIso]);
  const hasSelectedRangeAction = usesViewportScroll && Boolean(selectedDateRange && selectedGiteId && selectedRangeNights > 0);
  const pageStyle = useMemo(
    () =>
      ({
        "--calendar-accent": accentColor,
        "--calendar-accent-soft": hexToRgba(accentColor, 0.12),
        "--calendar-accent-strong": hexToRgba(accentColor, 0.24),
        "--calendar-mobile-topbar-offset": `${viewportStickyOffsets.topbar}px`,
        "--calendar-mobile-sticky-offset": `${viewportStickyOffsets.topbar + viewportStickyOffsets.hero}px`,
        "--calendar-mobile-weekdays-height": `${viewportStickyOffsets.weekdays}px`,
      }) as CSSProperties,
    [accentColor, viewportStickyOffsets.hero, viewportStickyOffsets.topbar, viewportStickyOffsets.weekdays]
  );

  const reservationsWithDetails = useMemo(
    () =>
      reservations.map((reservation) => {
        const details = reservationDetailsById[reservation.id];
        return {
          ...reservation,
          ...details,
          has_linked_contract:
            reservation.has_linked_contract ?? details?.has_linked_contract ?? Boolean(details?.linked_contract),
        } satisfies CalendarReservation;
      }),
    [reservationDetailsById, reservations]
  );

  const reservationsForGite = useMemo(
    () =>
      reservationsWithDetails
        .filter((reservation) => reservation.gite_id === selectedGiteId)
        .sort((left, right) => parseIsoDate(left.date_entree).getTime() - parseIsoDate(right.date_entree).getTime()),
    [reservationsWithDetails, selectedGiteId]
  );
  const occupationByMonthByGite = useMemo(() => {
    const byGite = new Map<string, Map<string, number>>();
    gites.forEach((gite) => {
      const byMonth = new Map<string, number>();
      monthBoundaries.forEach(({ key }) => {
        byMonth.set(key, 0);
      });
      byGite.set(gite.id, byMonth);
    });

    reservationsWithDetails.forEach((reservation) => {
      if (!reservation.gite_id || reservation.optionExpiresAt) return;
      const byMonth = byGite.get(reservation.gite_id);
      if (!byMonth) return;

      monthBoundaries.forEach(({ key, monthStart, monthEnd }) => {
        const occupiedNights = getReservationOverlapNights(reservation, monthStart, monthEnd);
        if (occupiedNights <= 0) return;
        byMonth.set(key, (byMonth.get(key) ?? 0) + occupiedNights);
      });
    });

    byGite.forEach((byMonth) => {
      monthBoundaries.forEach(({ key, daysInMonth }) => {
        const occupiedNights = byMonth.get(key) ?? 0;
        byMonth.set(key, daysInMonth > 0 ? occupiedNights / daysInMonth : 0);
      });
    });

    return byGite;
  }, [gites, monthBoundaries, reservationsWithDetails]);
  const topOccupationGiteIdByMonth = useMemo(() => {
    const leadersByMonth = new Map<string, string | null>();

    monthBoundaries.forEach(({ key }) => {
      let bestOccupation = -1;
      let leaderId: string | null = null;

      gites.forEach((gite) => {
        const occupation = occupationByMonthByGite.get(gite.id)?.get(key) ?? 0;

        if (occupation > bestOccupation + 1e-6) {
          bestOccupation = occupation;
          leaderId = gite.id;
          return;
        }

        if (Math.abs(occupation - bestOccupation) <= 1e-6 && leaderId) {
          const currentLeaderOrder = giteOrderById.get(leaderId) ?? Number.MAX_SAFE_INTEGER;
          const challengerOrder = giteOrderById.get(gite.id) ?? Number.MAX_SAFE_INTEGER;
          if (challengerOrder < currentLeaderOrder) {
            leaderId = gite.id;
          }
        }
      });

      leadersByMonth.set(key, bestOccupation > 0 ? leaderId : null);
    });

    return leadersByMonth;
  }, [giteOrderById, gites, monthBoundaries, occupationByMonthByGite]);
  const schoolHolidays = useTimelineSchoolHolidays(timeline.range);
  const schoolHolidayDates = useMemo(() => buildSchoolHolidayDateSet(schoolHolidays), [schoolHolidays]);

  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ reservationId: string; tracking: ReservationPaymentTracking; booking_source: string }>).detail;
      setReservationDetailsById((previous) => previous[detail.reservationId] ? {
        ...previous, [detail.reservationId]: { ...previous[detail.reservationId], payment_tracking: detail.tracking, booking_source: detail.booking_source },
      } : previous);
    };
    window.addEventListener(reservationPaymentChanged, changed);
    return () => window.removeEventListener(reservationPaymentChanged, changed);
  }, []);

  const mobileActionReservation = useMemo(
    () => (mobileActionReservationId ? reservationsForGite.find((reservation) => reservation.id === mobileActionReservationId) ?? null : null),
    [mobileActionReservationId, reservationsForGite]
  );

  useEffect(() => {
    const reservationIdsToLoad = [hoveredReservation?.reservationId, mobileActionReservationId].filter(
      (reservationId): reservationId is string => Boolean(reservationId)
    );
    if (!reservationIdsToLoad.length) return;

    reservationIdsToLoad.forEach((reservationId) => {
      if (reservationDetailsById[reservationId] || reservationDetailsLoadingById[reservationId]) return;

      setReservationDetailsLoadingById((previous) => {
        if (previous[reservationId]) return previous;
        return {
          ...previous,
          [reservationId]: true,
        };
      });

      void apiFetch<Reservation>(`/reservations/${reservationId}`)
        .then((details) => {
          setReservationDetailsById((previous) => ({
            ...previous,
            [reservationId]: {
              ...previous[reservationId],
              ...details,
              has_linked_contract: previous[reservationId]?.has_linked_contract ?? Boolean(details.linked_contract),
            },
          }));
        })
        .catch(() => undefined)
        .finally(() => {
          setReservationDetailsLoadingById((previous) => {
            const next = { ...previous };
            delete next[reservationId];
            return next;
          });
        });
    });
  }, [hoveredReservation?.reservationId, mobileActionReservationId, reservationDetailsById, reservationDetailsLoadingById]);

  const calendarMonths = useMemo(
    () =>
      calendarMonthSpecs.map((month) =>
        buildCalendarMonthData({
          year: month.year,
          monthIndex: month.monthIndex,
          displayIndex: month.index,
          reservations: reservationsForGite,
          schoolHolidayDates,
          todayDate,
          todayIso,
        })
      ),
    [calendarMonthSpecs, reservationsForGite, schoolHolidayDates, todayDate, todayIso]
  );

  const calendarMonthsByKey = useMemo(() => new Map(calendarMonths.map((item) => [item.index, item])), [calendarMonths]);
  const visibleMonth = calendarMonthsByKey.get(activeMonthIndex) ?? calendarMonthsByKey.get(locationMonth) ?? calendarMonths[0] ?? null;
  const visibleYear = visibleMonth?.year ?? linkedYear;
  const goToVisibleYear = (targetYear: number) => {
    setHoveredReservation(null);
    setSelectedDateRange(null);
    closeMobileReservationActions();
    void jumpTo({ kind: "month", value: monthKey(targetYear, visibleMonth?.monthNumber ?? 1) });
  };
  const mobileYearOptions = useMemo(
    () => Array.from({ length: 11 }, (_, index) => visibleYear - 5 + index).filter((value) => timelineMonthIsValid(monthKey(value, 1))),
    [visibleYear]
  );

  const hoveredReservationDetails = useMemo(() => {
    if (!hoveredReservation) return null;
    const reservation = reservationsForGite.find((item) => item.id === hoveredReservation.reservationId) ?? null;
    if (!reservation) return null;
    return {
      reservation,
      month: calendarMonthsByKey.get(hoveredReservation.monthIndex) ?? null,
    };
  }, [calendarMonthsByKey, hoveredReservation, reservationsForGite]);

  useEffect(() => {
    if (mobileActionReservationId && !mobileActionReservation) {
      closeMobileReservationActions();
    }
  }, [mobileActionReservation, mobileActionReservationId]);

  const selectableDateSetsByMonth = useMemo(() => {
    const map = new Map<number, Set<string>>();
    for (const monthData of calendarMonths) {
      const selectableDates = new Set<string>();
      monthData.weeks.forEach((week) => {
        week.days.forEach((day) => {
          if (day.isCurrentMonth && !day.isOccupied && !day.isPast) {
            selectableDates.add(day.isoDate);
          }
        });
      });
      map.set(monthData.index, selectableDates);
    }
    return map;
  }, [calendarMonths]);

  const selectableDates = useMemo(
    () => new Set([...selectableDateSetsByMonth.values()].flatMap((dates) => [...dates])),
    [selectableDateSetsByMonth]
  );

  const isSelectableDateRange = useCallback(
    (startIso: string, endIso: string) => {
      const startDate = parseIsoDate(startIso);
      const endDate = parseIsoDate(endIso);
      if (endDate.getTime() < startDate.getTime()) return false;

      for (let cursor = startDate; cursor.getTime() < endDate.getTime(); cursor = addUtcDays(cursor, 1)) {
        if (!selectableDates.has(toIsoDate(cursor))) return false;
      }

      return true;
    },
    [selectableDates]
  );

  const toggleDateSelection = useCallback(
    (monthIndex: number, isoDate: string) => {
      const selectableDatesForMonth = selectableDateSetsByMonth.get(monthIndex);
      const canStartSelection = Boolean(selectableDatesForMonth?.has(isoDate));

      setSelectedDateRange((current) => {
        if (!current) {
          if (!canStartSelection) return current;
          return { monthIndex, startIso: isoDate, endIso: isoDate };
        }

        if (current.startIso === isoDate && current.endIso === isoDate) {
          return null;
        }

        if (isoDate >= current.startIso && isoDate <= current.endIso) {
          if (!canStartSelection) return current;
          return { monthIndex, startIso: isoDate, endIso: isoDate };
        }

        const nextStartIso = isoDate < current.startIso ? isoDate : current.startIso;
        const nextEndIso = isoDate > current.endIso ? isoDate : current.endIso;

        if (!isSelectableDateRange(nextStartIso, nextEndIso)) {
          if (!canStartSelection) return current;
          return { monthIndex, startIso: isoDate, endIso: isoDate };
        }

        return {
          monthIndex: monthKeyForDate(parseIsoDate(nextStartIso)),
          startIso: nextStartIso,
          endIso: nextEndIso,
        };
      });
    },
    [isSelectableDateRange, selectableDateSetsByMonth]
  );

  const buildCalendarBackHref = useCallback(
    (monthNumber: number, targetYear = visibleYear) =>
      buildCalendarReservationReturnHref({
        giteId: selectedGiteId,
        year: targetYear,
        month: monthNumber,
      }),
    [selectedGiteId, visibleYear]
  );

  const openReservationInsertFromSelection = useCallback(
    (monthNumber: number, targetYear = visibleYear) => {
      if (!selectedDateRange || !selectedGiteId || selectedRangeNights <= 0) return;

      const params = new URLSearchParams();
      params.set("create", "1");
      params.set("entry", selectedDateRange.startIso);
      params.set("exit", selectedDateRange.endIso);
      params.set("year", String(targetYear));
      params.set("month", String(monthNumber));
      params.set("tab", selectedGiteId);
      navigate(`/reservations?${params.toString()}`);
    },
    [navigate, selectedDateRange, selectedGiteId, selectedRangeNights, visibleYear]
  );

  const openMobileReservationCreateFromSelection = useCallback(
    (monthNumber: number, targetYear = visibleYear) => {
      if (!selectedDateRange || !selectedGiteId || selectedRangeNights <= 0) return;

      navigate(
        buildMobileReservationEditorHref({
          mode: "create",
          origin: "calendar",
          backHref: buildCalendarBackHref(monthNumber, targetYear),
          giteId: selectedGiteId,
          entry: selectedDateRange.startIso,
          exit: selectedDateRange.endIso,
        })
      );
    },
    [buildCalendarBackHref, navigate, selectedDateRange, selectedGiteId, selectedRangeNights]
  );

  const openReservationInListing = useCallback(
    (reservation: Reservation) => {
      const params = new URLSearchParams();
      const reservationStartDate = parseIsoDate(reservation.date_entree);
      params.set("focus", reservation.id);
      params.set("year", String(reservationStartDate.getUTCFullYear()));
      if (reservation.gite_id) {
        params.set("tab", reservation.gite_id);
      }
      navigate(`/reservations?${params.toString()}#reservation-${reservation.id}`);
    },
    [navigate]
  );

  const openMobileReservationEditPage = useCallback(
    (reservation: CalendarReservation, options?: { monthNumber?: number; year?: number }) => {
      const reservationStartDate = parseIsoDate(reservation.date_entree);
      const targetYear = options?.year ?? reservationStartDate.getUTCFullYear();
      const targetMonth = options?.monthNumber ?? reservationStartDate.getUTCMonth() + 1;

      closeMobileReservationActions();
      setSelectedDateRange(null);
      navigate(
        buildMobileReservationEditorHref({
          mode: "edit",
          origin: "calendar",
          backHref: buildCalendarReservationReturnHref({
            giteId: reservation.gite_id ?? selectedGiteId,
            year: targetYear,
            month: targetMonth,
          }),
          reservationId: reservation.id,
        })
      );
    },
    [navigate, selectedGiteId]
  );

  const handleReservationOpen = useCallback(
    (reservation: CalendarReservation) => {
      if (reservation.optionExpiresAt) {
        navigate("/demandes/" + encodeURIComponent(reservation.id.slice("option:".length)));
        return;
      }
      if (usesViewportScroll) {
        setSelectedDateRange(null);
        setSourcePickerReservationId(null);
        setSourceUpdateError(null);
        setMobileActionReservationId((current) => (current === reservation.id ? null : reservation.id));
        return;
      }

      setHoveredReservation(null);
      setDesktopReservation(reservation);
    },
    [navigate, usesViewportScroll]
  );

  const handleReservationInsertFromSelection = useCallback(
    (monthNumber: number, targetYear = visibleYear) => {
      if (usesViewportScroll) {
        openMobileReservationCreateFromSelection(monthNumber, targetYear);
        return;
      }

      openReservationInsertFromSelection(monthNumber, targetYear);
    },
    [openMobileReservationCreateFromSelection, openReservationInsertFromSelection, usesViewportScroll, visibleYear]
  );

  const getScrollOffset = useCallback(
    (kind: "month" | "date") => {
      const stickyHeight = viewportStickyOffsets.weekdays || weekdaysRef.current?.getBoundingClientRect().height || 0;
      const viewportChromeOffset = usesViewportScroll ? viewportStickyOffsets.topbar + viewportStickyOffsets.hero : 0;
      if (stickyHeight <= 0) {
        return (kind === "month" ? DEFAULT_MONTH_SCROLL_OFFSET : DEFAULT_DAY_SCROLL_OFFSET) + viewportChromeOffset;
      }

      return viewportChromeOffset + stickyHeight + (kind === "month" ? 18 : 10);
    },
    [usesViewportScroll, viewportStickyOffsets.hero, viewportStickyOffsets.topbar, viewportStickyOffsets.weekdays]
  );

  const scrollToMonth = useCallback((monthIndex: number, behavior: ScrollBehavior = "smooth") => {
    const target = monthSectionRefs.current[monthIndex];
    if (!target) return false;

    const topOffset = getScrollOffset("month");

    if (usesViewportScroll) {
      window.scrollTo({
        top: getViewportScrollTargetTop(target, topOffset),
        behavior,
      });
    } else {
      const container = boardScrollRef.current;
      if (!container) return false;

      container.scrollTo({
        top: getContainerScrollTargetTop(container, target, topOffset),
        behavior,
      });
    }

    setActiveMonthIndex(monthIndex);
    return true;
  }, [getScrollOffset, usesViewportScroll]);

  const scrollToDate = useCallback(
    (isoDate: string, behavior: ScrollBehavior = "smooth") => {
      const target = dayRefs.current[isoDate];
      if (!target) return false;

      const monthHeaderOffset = usesViewportScroll ? getCalendarMonthHeaderHeight(target) + 8 : 0;
      const topOffset = getScrollOffset("date") + monthHeaderOffset;

      if (usesViewportScroll) {
        window.scrollTo({
          top: getViewportScrollTargetTop(target, topOffset),
          behavior,
        });
      } else {
        const container = boardScrollRef.current;
        if (!container) return false;

        container.scrollTo({
          top: getContainerScrollTargetTop(container, target, topOffset),
          behavior,
        });
      }

      setActiveMonthIndex(monthKeyForDate(parseIsoDate(isoDate)));
      return true;
    },
    [getScrollOffset, usesViewportScroll]
  );

  useEffect(() => {
    if (loading || !calendarMonths.length || !pendingScrollTarget) return;
    const frame = window.requestAnimationFrame(() => {
      const target = pendingScrollTarget;
      if (target.kind === "date") {
        if (!scrollToDate(target.value, "instant")) scrollToMonth(monthKeyForDate(parseIsoDate(target.value)), "instant");
      } else {
        scrollToMonth(target.value, "instant");
      }
      setPendingScrollTarget(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [calendarMonths, loading, pendingScrollTarget, scrollToDate, scrollToMonth]);

  useEffect(() => {
    let frameId = 0;

    const updateVisibleMonth = () => {
      const container = boardScrollRef.current;
      if (pendingScrollTarget || !calendarMonths.length || !container) return;
      const offset = getScrollOffset("month") + 2;
      const currentTop = (usesViewportScroll ? getViewportScrollTop() : container.scrollTop) + offset;
      let nextActiveMonthIndex = calendarMonths[0].index;

      for (const monthData of calendarMonths) {
        const section = monthSectionRefs.current[monthData.index];
        if (!section) continue;
        const sectionTop = usesViewportScroll ? getViewportScrollTargetTop(section, 0) : getContainerScrollTargetTop(container, section, 0);
        if (sectionTop <= currentTop) nextActiveMonthIndex = monthData.index;
        else break;
      }

      setActiveMonthIndex((current) => (current === nextActiveMonthIndex ? current : nextActiveMonthIndex));
    };

    const handleScroll = () => {
      if (frameId) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = 0;
        updateVisibleMonth();
      });
    };

    updateVisibleMonth();
    const scrollTarget: Window | HTMLDivElement | null = usesViewportScroll ? window : boardScrollRef.current;
    if (!scrollTarget) return;

    scrollTarget.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll, { passive: true });

    return () => {
      scrollTarget.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
      if (frameId) window.cancelAnimationFrame(frameId);
    };
  }, [calendarMonths, getScrollOffset, pendingScrollTarget, selectedGiteId, usesViewportScroll]);

  useEffect(() => {
    if (usesViewportScroll || !hoveredReservation?.segmentKey) {
      setFloatingPopoverLayout((current) => (current === null ? current : null));
      return;
    }

    let frameId = 0;

    const updateFloatingPopoverLayout = () => {
      const target = segmentRefs.current[hoveredReservation.segmentKey];
      if (!target || !target.isConnected) {
        setFloatingPopoverLayout((current) => (current === null ? current : null));
        return;
      }

      const rect = target.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const horizontalMargin = 12;
      const verticalMargin = 12;
      const gap = 12;
      const width = Math.min(320, Math.max(260, viewportWidth - horizontalMargin * 2));
      const maxLeft = Math.max(horizontalMargin, viewportWidth - width - horizontalMargin);
      const top = Math.max(verticalMargin, rect.bottom + gap);
      const left = clamp(rect.left, horizontalMargin, maxLeft);
      const maxHeight = Math.max(96, viewportHeight - top - verticalMargin);
      const isOffscreen = rect.bottom < 0 || rect.top > viewportHeight || rect.right < 0 || rect.left > viewportWidth;

      if (isOffscreen) {
        setFloatingPopoverLayout((current) => (current === null ? current : null));
        return;
      }

      setFloatingPopoverLayout((current) => {
        if (
          current &&
          current.top === top &&
          current.left === left &&
          current.width === width &&
          current.maxHeight === maxHeight
        ) {
          return current;
        }

        return {
          top,
          left,
          width,
          maxHeight,
        };
      });
    };

    const scheduleLayoutUpdate = () => {
      if (frameId) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = 0;
        updateFloatingPopoverLayout();
      });
    };

    updateFloatingPopoverLayout();

    const boardScrollNode = boardScrollRef.current;
    boardScrollNode?.addEventListener("scroll", scheduleLayoutUpdate, { passive: true });
    window.addEventListener("scroll", scheduleLayoutUpdate, { passive: true });
    window.addEventListener("resize", scheduleLayoutUpdate, { passive: true });

    return () => {
      boardScrollNode?.removeEventListener("scroll", scheduleLayoutUpdate);
      window.removeEventListener("scroll", scheduleLayoutUpdate);
      window.removeEventListener("resize", scheduleLayoutUpdate);
      if (frameId) {
        window.cancelAnimationFrame(frameId);
      }
    };
  }, [hoveredReservation?.segmentKey, usesViewportScroll]);

  if (loading) {
    return (
      <div className="card">
        <div className="section-title">Calendrier</div>
        <p>Chargement du calendrier...</p>
      </div>
    );
  }

  if (!timeline.range && timeline.error) {
    return (
      <div className="card">
        <div className="section-title">Calendrier</div>
        <p role="alert">{timeline.error}</p>
        <button type="button" className="secondary" onClick={timeline.retry}>Réessayer</button>
      </div>
    );
  }

  if (!gites.length) {
    return (
      <div className="card">
        <div className="section-title">Calendrier</div>
        <p>Aucun gîte disponible.</p>
      </div>
    );
  }

  const hasMobileOverlay = usesViewportScroll && Boolean(mobileActionReservation);

  return (
    <div
      className={`calendar-page${hasSelectedRangeAction ? " calendar-page--quick-create-visible" : ""}${
        hasMobileOverlay ? " calendar-page--mobile-overlay-visible" : ""
      }`}
      style={pageStyle}
    >
      <section ref={heroRef} className="card calendar-hero">
        <div className="calendar-hero__header">
          {!usesViewportScroll ? (
            <label className="calendar-month-trigger">
              <span>{MONTHS[(visibleMonth?.monthNumber ?? 1) - 1].toLocaleLowerCase("fr-FR")}</span>
              <select
                id="calendar-month-select"
                value={visibleMonth?.monthNumber ?? 1}
                onChange={(event) => {
                  void jumpTo({ kind: "month", value: monthKey(visibleYear, Number(event.target.value)) });
                }}
                aria-label="Sélection du mois"
              >
                {MONTHS.map((label, index) => (
                  <option key={label} value={index + 1}>
                    {label}
                  </option>
                ))}
              </select>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </label>
          ) : null}

          <div className="calendar-hero__actions">
            {usesViewportScroll ? (
              <div className="calendar-gite-buttons" role="group" aria-label="Sélection du gîte">
                {gites.map((gite) => (
                  <button
                    type="button"
                    key={gite.id}
                    className="calendar-gite-button"
                    aria-label={gite.nom}
                    aria-pressed={selectedGiteId === gite.id}
                    title={gite.nom}
                    onClick={() => setSelectedGiteId(gite.id)}
                  >
                    {gite.prefixe_contrat.trim().slice(0, 2).toUpperCase() || gite.nom.trim().slice(0, 1).toUpperCase()}
                  </button>
                ))}
              </div>
            ) : (
              <GiteTabs
                activeId={selectedGiteId}
                items={calendarGiteTabItems}
                onChange={setSelectedGiteId}
                ariaLabel="Sélection du gîte"
                className="reservations-tabs--calendar"
              />
            )}

            {!usesViewportScroll && selectedGite ? <GiteTasksButton giteId={selectedGite.id} giteName={selectedGite.nom} /> : null}
            {!usesViewportScroll ? (
              <button
                type="button"
                className="calendar-today-button"
                onClick={() => {
                  void jumpTo({ kind: "date", value: todayIso });
                  setHoveredReservation(null);
                }}
              >
                Aujourd&apos;hui
              </button>
            ) : null}

            <div className="calendar-year-switch" aria-label="Sélection de l'année">
              <button
                type="button"
                className="calendar-year-switch__button"
                onClick={() => {
                  goToVisibleYear(visibleYear - 1);
                }}
                aria-label="Année précédente"
              >
                ‹
              </button>
              {usesViewportScroll ? (
                <select
                  className="calendar-year-switch__select"
                  value={visibleYear}
                  onChange={(event) => goToVisibleYear(Number(event.target.value))}
                  aria-label="Choisir une année"
                >
                  {mobileYearOptions.map((optionYear) => (
                    <option key={optionYear} value={optionYear}>{optionYear}</option>
                  ))}
                </select>
              ) : (
                <strong>{visibleYear}</strong>
              )}
              <button
                type="button"
                className="calendar-year-switch__button"
                onClick={() => {
                  goToVisibleYear(visibleYear + 1);
                }}
                aria-label="Année suivante"
              >
                ›
              </button>
            </div>
          </div>
        </div>
      </section>

      {error && <p className="note" role="alert">{error}</p>}
      {timeline.error && <div className="note" role="alert">{timeline.error} <button type="button" className="secondary" onClick={timeline.retry}>Réessayer</button></div>}
      <div className="calendar-layout">
        <section className="card calendar-board">
          <div ref={boardScrollRef} className="calendar-board__scroll">
            <div ref={weekdaysRef} className="calendar-weekdays" role="row">
              {WEEKDAYS.map((day) => (
                <div key={day.full} className="calendar-weekdays__item" role="columnheader" aria-label={day.full}>
                  <span className="calendar-weekdays__item-full">{day.full}</span>
                  <span className="calendar-weekdays__item-short" aria-hidden="true">
                    {day.short}
                  </span>
                </div>
              ))}
            </div>

            <div className="calendar-months" ref={monthListRef}>
              {timeline.hasPrevious && <MonthTimelineEdge direction="previous" busy={timeline.busy} onLoad={() => timeline.extend(-1)} />}
              {calendarMonths.map((monthData) => {
                const shouldRenderSegments = Math.abs(monthData.index - activeMonthIndex) <= RENDERED_MONTH_RADIUS;
                const selectedRangeForMonth = selectedDateRange;
                const isSelectedGiteMonthLeader = topOccupationGiteIdByMonth.get(`${monthData.year}-${monthData.monthNumber}`) === selectedGiteId;

                return (
                  <section
                    key={monthData.index}
                    data-timeline-month={monthData.index}
                    ref={(node) => {
                      monthSectionRefs.current[monthData.index] = node;
                    }}
                    className={`calendar-month-section${monthData.index === activeMonthIndex ? " calendar-month-section--active" : ""}`}
                    aria-label={monthData.title}
                  >
                    <header className="calendar-month-section__header">
                      <div>
                        <p className="calendar-month-section__eyebrow">{monthData.subtitle}</p>
                        <h2>{monthData.title}</h2>
                      </div>
                      <div
                        className={`calendar-month-section__summary${
                          isSelectedGiteMonthLeader ? " calendar-month-section__summary--leader" : ""
                        }`}
                      >
                        {isSelectedGiteMonthLeader ? (
                          <span className="calendar-month-section__summary-crown" aria-label="Meilleur taux de remplissage du mois">
                            <CrownIcon />
                          </span>
                        ) : null}
                        <span>
                          {usesViewportScroll
                            ? formatRoundedEuro(monthData.revenueTotal)
                            : `${monthData.reservations.length} séjour${monthData.reservations.length > 1 ? "s" : ""}`}
                        </span>
                        <strong>{Math.round(monthData.occupancyRate * 100)}%</strong>
                      </div>
                    </header>

                    <div className="calendar-weeks">
                      {monthData.weeks.map((week) => (
                        <section
                          key={`${monthData.monthNumber}-${week.index}`}
                          className={`calendar-week${
                            hoveredReservation?.monthIndex === monthData.index && hoveredReservation.weekIndex === week.index
                              ? " calendar-week--overlay-active"
                              : ""
                          }`}
                          aria-label={`Semaine ${week.index + 1}`}
                        >
                          <div className="calendar-week__days">
                            {week.days.map((day) => {
                              const canStartSelection = selectableDateSetsByMonth.get(monthData.index)?.has(day.isoDate) ?? false;
                              const canEndSelection =
                                selectedRangeForMonth !== null &&
                                day.isCurrentMonth &&
                                !day.isPast &&
                                day.isoDate > selectedRangeForMonth.startIso &&
                                isSelectableDateRange(selectedRangeForMonth.startIso, day.isoDate);
                              const isSelectable = canStartSelection || canEndSelection;
                              const isSelected =
                                selectedRangeForMonth !== null &&
                                day.isCurrentMonth &&
                                day.isoDate >= selectedRangeForMonth.startIso &&
                                day.isoDate <= selectedRangeForMonth.endIso;
                              const isSelectionEnd = day.isCurrentMonth && selectedRangeForMonth?.endIso === day.isoDate;

                              return (
                                <article
                                  key={day.isoDate}
                                  ref={(node) => {
                                    if (!day.isCurrentMonth) return;
                                    dayRefs.current[day.isoDate] = node;
                                  }}
                                  className={[
                                    "calendar-day",
                                    day.isCurrentMonth ? "" : "calendar-day--ghost",
                                    day.isSchoolHoliday ? "calendar-day--school-holiday" : "",
                                    day.isOccupied ? "calendar-day--occupied" : "",
                                    day.isPast ? "calendar-day--past" : "",
                                    day.isConnectedToPrevious ? "calendar-day--occupied-connected-left" : "",
                                    day.isConnectedToNext ? "calendar-day--occupied-connected-right" : "",
                                    day.isToday ? "calendar-day--today" : "",
                                    isSelectable ? "calendar-day--selectable" : "",
                                    isSelected ? "calendar-day--selected" : "",
                                    isSelectionEnd ? "calendar-day--selection-end" : "",
                                  ]
                                    .filter(Boolean)
                                    .join(" ")}
                                  onClick={isSelectable ? () => toggleDateSelection(monthData.index, day.isoDate) : undefined}
                                  onKeyDown={
                                    isSelectable
                                      ? (event) => {
                                          if (event.key !== "Enter" && event.key !== " ") return;
                                          event.preventDefault();
                                          toggleDateSelection(monthData.index, day.isoDate);
                                        }
                                      : undefined
                                  }
                                  tabIndex={isSelectable ? 0 : undefined}
                                  aria-pressed={isSelectable ? isSelected : undefined}
                                >
                                  {day.isCurrentMonth ? (
                                    <>
                                      <div className="calendar-day__number-wrap">
                                        <span className="calendar-day__number">{day.dayNumber}</span>
                                      </div>
                                      {isSelectionEnd && selectedRangeNights > 0 ? (
                                        <button
                                          type="button"
                                          className="calendar-day__add-button"
                                          aria-label="Créer une réservation sur ces dates"
                                          onClick={(event) => {
                                            event.stopPropagation();
                                            handleReservationInsertFromSelection(monthData.monthNumber, monthData.year);
                                          }}
                                        >
                                          +
                                        </button>
                                      ) : null}
                                    </>
                                  ) : null}
                                </article>
                              );
                            })}
                          </div>

                          {shouldRenderSegments ? (
                            <div className="calendar-week__segments">
                              {week.segments.map((segment) => {
                                const segmentKey = `${segment.id}-${monthData.year}-${monthData.monthNumber}-${week.index}-${segment.startColumn}`;

                                return (
                                  <div
                                    key={segmentKey}
                                    ref={(node) => {
                                      segmentRefs.current[segmentKey] = node;
                                    }}
                                    className={[
                                      "calendar-reservation",
                                      segment.reservation.optionExpiresAt ? "calendar-reservation--option" : "",
                                      segment.showLabel ? "" : "calendar-reservation--continuation",
                                      segment.isPast ? "calendar-reservation--past" : "",
                                      hoveredReservation?.segmentKey === segmentKey ? "calendar-reservation--hovered" : "",
                                      segment.continuesFromPreviousWeek ? "calendar-reservation--continues-from-previous" : "",
                                      segment.continuesToNextWeek ? "calendar-reservation--continues-to-next" : "",
                                      segment.isDepartureMarker ? "calendar-reservation--departure-marker" : "",
                                    ]
                                      .filter(Boolean)
                                      .join(" ")}
                                    style={
                                      {
                                        gridColumn: `${segment.startColumn} / ${segment.endColumn + 1}`,
                                        "--calendar-reservation-span": String(segment.endColumn - segment.startColumn + 1),
                                        "--calendar-reservation-bg": getPaymentColorFromMap(getBookingSource(segment.reservation), paymentColorMap),
                                        "--calendar-reservation-fg": getPaymentTextColorFromMap(getBookingSource(segment.reservation), paymentColorMap),
                                      } as CSSProperties
                                    }
                                    onMouseEnter={() =>
                                      !segment.reservation.optionExpiresAt && setHoveredReservation({
                                        reservationId: segment.reservation.id,
                                        monthIndex: monthData.index,
                                        weekIndex: week.index,
                                        segmentKey,
                                      })
                                    }
                                    onMouseLeave={() =>
                                      setHoveredReservation((current) => (current?.segmentKey === segmentKey ? null : current))
                                    }
                                    onFocus={() =>
                                      !segment.reservation.optionExpiresAt && setHoveredReservation({
                                        reservationId: segment.reservation.id,
                                        monthIndex: monthData.index,
                                        weekIndex: week.index,
                                        segmentKey,
                                      })
                                    }
                                    onBlur={() =>
                                      setHoveredReservation((current) => (current?.segmentKey === segmentKey ? null : current))
                                    }
                                    onClick={() => handleReservationOpen(segment.reservation)}
                                    onKeyDown={(event) => {
                                      if (event.key !== "Enter" && event.key !== " ") return;
                                      event.preventDefault();
                                      handleReservationOpen(segment.reservation);
                                    }}
                                    aria-describedby={hoveredReservation?.segmentKey === segmentKey ? "calendar-floating-popover" : undefined}
                                    aria-label={segment.reservation.optionExpiresAt ? segment.label : undefined}
                                    title={segment.reservation.optionExpiresAt ? "En option jusqu’au " + formatShortDate(segment.reservation.optionExpiresAt) : undefined}
                                    tabIndex={0}
                                  >
                                    {segment.showLabel ? (
                                      <>
                                        <span className="calendar-reservation__content">
                                          <strong className="calendar-reservation__label">
                                            <span className="calendar-reservation__label-group">
                                              {hasLinkedContract(segment.reservation) ? (
                                                <span
                                                  className="calendar-reservation__contract-indicator"
                                                  title="Contrat lié"
                                                  aria-hidden="true"
                                                >
                                                  <ReservationContractIcon />
                                                </span>
                                              ) : null}
                                              <span className="calendar-reservation__label-text">{segment.label}</span>
                                            </span>
                                          </strong>
                                          {!segment.reservation.optionExpiresAt ? <span className="calendar-reservation__price">
                                            {formatEuro(
                                              getReservationMonthlyAmountsForMonth(
                                                segment.reservation,
                                                monthData.year,
                                                monthData.monthNumber
                                              ).total
                                            )}
                                          </span> : null}
                                        </span>
                                      </>
                                    ) : null}
                                  </div>
                                );
                              })}
                            </div>
                          ) : null}
                        </section>
                      ))}
                    </div>
                  </section>
                );
              })}
              {timeline.hasNext && <MonthTimelineEdge direction="next" busy={timeline.busy} onLoad={() => timeline.extend(1)} />}
            </div>
          </div>
        </section>

        <aside className="calendar-sidebar">
          <section className="card calendar-sidebar__card">
            <div className="section-title">Aperçu</div>
            <p className="calendar-sidebar__month-label">{visibleMonth?.title}</p>
            <div className="calendar-metrics">
              <div className="calendar-metric">
                <span>Taux d&apos;occupation</span>
                <strong>{visibleMonth ? Math.round(visibleMonth.occupancyRate * 100) : 0}%</strong>
              </div>
              <div className="calendar-metric">
                <span>Nuits réservées</span>
                <strong>{visibleMonth?.occupiedNights ?? 0}</strong>
              </div>
              <div className="calendar-metric">
                <span>Séjours</span>
                <strong>{visibleMonth?.reservations.length ?? 0}</strong>
              </div>
            </div>
          </section>

          <section className="card calendar-sidebar__card">
            <div className="section-title">Séjours du mois</div>
            <p className="calendar-sidebar__month-label">{visibleMonth?.title}</p>
            {selectedDateRange && selectedRangeNights > 0 ? (
              <article className="calendar-stay calendar-stay--selection calendar-stay--focused">
                <div className="calendar-stay__head">
                  <strong className="calendar-stay__title">Dates sélectionnées</strong>
                  <span>{selectedGite?.nom ?? "Gîte"}</span>
                </div>
                <p>{selectedRangeSummary}</p>
                <div className="calendar-stay__meta">
                  <span>
                    {selectedRangeNights} nuit
                    {selectedRangeNights > 1 ? "s" : ""}
                  </span>
                  <strong>
                    {formatShortDate(selectedDateRange.startIso)} → {formatShortDate(selectedRangeExitIso)}
                  </strong>
                </div>
                <small>Disponible pour une nouvelle réservation</small>
              </article>
            ) : hoveredReservationDetails?.month?.index === activeMonthIndex ? (
              <article className="calendar-stay calendar-stay--highlighted calendar-stay--focused">
                <div className="calendar-stay__head">
                  <strong className="calendar-stay__title">
                    {hasLinkedContract(hoveredReservationDetails.reservation) ? (
                      <span className="calendar-reservation__contract-indicator" title="Contrat lié" aria-hidden="true">
                        <ReservationContractIcon />
                      </span>
                    ) : null}
                    <span>{hoveredReservationDetails.reservation.hote_nom}</span>
                  </strong>
                  <span>
                    {hoveredReservationDetails.reservation.nb_adultes} adulte
                    {hoveredReservationDetails.reservation.nb_adultes > 1 ? "s" : ""}
                  </span>
                </div>
                <p>
                  {formatShortDate(hoveredReservationDetails.reservation.date_entree)} →{" "}
                  {formatShortDate(hoveredReservationDetails.reservation.date_sortie)}
                </p>
                <div className="calendar-stay__meta">
                  <span>
                    {hoveredReservationDetails.reservation.nb_nuits} nuit
                    {hoveredReservationDetails.reservation.nb_nuits > 1 ? "s" : ""}
                  </span>
                  <strong>
                    {formatEuro(
                      getReservationMonthlyAmountsForMonth(
                        hoveredReservationDetails.reservation,
                        hoveredReservationDetails.month?.year ?? visibleYear,
                        (hoveredReservationDetails.month?.monthNumber ?? activeMonthIndex + 1)
                      ).total
                    )}
                  </strong>
                </div>
                <small>{bookingSources.label(getBookingSource(hoveredReservationDetails.reservation))}</small>
                {hoveredReservationDetails.reservation.commentaire ? (
                  <p className="calendar-stay__note">{hoveredReservationDetails.reservation.commentaire}</p>
                ) : null}
              </article>
            ) : (
              <p className="calendar-sidebar__empty">Touchez ou survolez une réservation pour consulter rapidement les détails du séjour.</p>
            )}
          </section>
        </aside>
      </div>

      {hasSelectedRangeAction ? (
        <div className="calendar-quick-create-bar" role="status" aria-live="polite">
          <div className="calendar-quick-create-bar__content">
            <strong>{selectedRangeNights} nuit{selectedRangeNights > 1 ? "s" : ""}</strong>
            <span>{selectedRangeSummary}</span>
          </div>
          <div className="calendar-quick-create-bar__actions">
            <button type="button" className="calendar-quick-create-bar__ghost" onClick={() => setSelectedDateRange(null)}>
              Effacer
            </button>
            <button
              type="button"
              className="calendar-quick-create-bar__primary"
              onClick={() => handleReservationInsertFromSelection((selectedDateRange?.monthIndex ?? activeMonthIndex) + 1)}
            >
              Éditer
            </button>
          </div>
        </div>
      ) : null}

      {!usesViewportScroll && hoveredReservationDetails?.reservation && floatingPopoverLayout
        ? createPortal(
            <div
              id="calendar-floating-popover"
              className="calendar-floating-popover"
              role="tooltip"
              style={{
                top: floatingPopoverLayout.top,
                left: floatingPopoverLayout.left,
                width: floatingPopoverLayout.width,
                maxHeight: floatingPopoverLayout.maxHeight,
              }}
            >
              <div className="calendar-floating-popover__title">
                {hasLinkedContract(hoveredReservationDetails.reservation) ? (
                  <span className="calendar-reservation__contract-indicator" title="Contrat lié" aria-hidden="true">
                    <ReservationContractIcon />
                  </span>
                ) : null}
                <span>{hoveredReservationDetails.reservation.hote_nom}</span>
              </div>
              <div className="calendar-floating-popover__row">
                <span>Séjour</span>
                <strong>
                  {formatShortDate(hoveredReservationDetails.reservation.date_entree)} →{" "}
                  {formatShortDate(hoveredReservationDetails.reservation.date_sortie)}
                </strong>
              </div>
              <div className="calendar-floating-popover__row">
                <span>Voyageurs</span>
                <strong>
                  {hoveredReservationDetails.reservation.nb_adultes} adulte
                  {hoveredReservationDetails.reservation.nb_adultes > 1 ? "s" : ""}
                </strong>
              </div>
              <div className="calendar-floating-popover__row">
                <span>Montant</span>
                <strong>
                  {formatEuro(
                    getReservationMonthlyAmountsForMonth(
                      hoveredReservationDetails.reservation,
                      hoveredReservationDetails.month?.year ?? visibleYear,
                      hoveredReservationDetails.month?.monthNumber ?? activeMonthIndex + 1
                    ).total
                  )}
                </strong>
              </div>
              <div className="calendar-floating-popover__row">
                <span>Origine</span>
                <strong>{bookingSources.label(getBookingSource(hoveredReservationDetails.reservation))}</strong>
              </div>
              {hoveredReservationDetails.reservation.commentaire ? (
                <p className="calendar-floating-popover__note">{hoveredReservationDetails.reservation.commentaire}</p>
              ) : null}
            </div>,
            document.body
          )
        : null}

      {desktopReservation ? (
        <DesktopReservationDialog
          key={desktopReservation.id}
          reservations={[{ label: "Séjour", reservation: { ...desktopReservation, gite: gites.find((gite) => gite.id === desktopReservation.gite_id) } }]}
          initialReservationId={desktopReservation.id}
          onClose={() => setDesktopReservation(null)}
          onOpenReservation={openReservationInListing}
          onSaved={(updated) => {
            setReservationDetailsById((current) => ({ ...current, [updated.id]: { ...updated, has_linked_contract: Boolean(updated.linked_contract) } }));
            setReservations((current) => current.map((item) => item.id === updated.id ? { ...updated, has_linked_contract: Boolean(updated.linked_contract) } : item));
            void timeline.refresh();
          }}
        />
      ) : null}

      {usesViewportScroll && mobileActionReservation ? (
        <MobileReservationInfoDrawer
          open
          title={getReservationDisplayLabel(mobileActionReservation)}
          reservation={mobileActionReservation}
          paymentLoading={Boolean(reservationDetailsLoadingById[mobileActionReservation.id])}
          giteId={mobileActionReservation.gite_id}
          giteName={selectedGite?.nom}
          total={getReservationMonthlyAmountsForMonth(
            mobileActionReservation,
            visibleYear,
            visibleMonth?.monthNumber ?? activeMonthIndex + 1
          ).total}
          onToggleSource={() => {
            setSourceUpdateError(null);
            setSourcePickerReservationId((current) => current === mobileActionReservation.id ? null : mobileActionReservation.id);
          }}
          onClose={closeMobileReservationActions}
          onEdit={() =>
            openMobileReservationEditPage(mobileActionReservation, {
              monthNumber: visibleMonth?.monthNumber ?? activeMonthIndex + 1,
              year: visibleYear,
            })
          }
          highlightedCard={
            mobileActionReservation.linked_contract
              ? {
                  label: "Restant dû contrat",
                  value: formatEuro(mobileActionReservation.linked_contract.solde_montant),
                  hint:
                    mobileActionReservation.linked_contract.statut_paiement_solde === "regle"
                      ? "Solde payé"
                      : balanceStatusUpdatingByContractId[mobileActionReservation.linked_contract.id]
                        ? "Mise à jour..."
                        : "Touchez pour marquer comme payé",
                  onClick:
                    mobileActionReservation.linked_contract.statut_paiement_solde === "regle" ||
                    balanceStatusUpdatingByContractId[mobileActionReservation.linked_contract.id]
                      ? undefined
                      : () => {
                          void markLinkedContractBalancePaid(mobileActionReservation);
                        },
                  disabled: Boolean(
                    balanceStatusUpdatingByContractId[mobileActionReservation.linked_contract.id],
                  ),
                }
              : hasLinkedContract(mobileActionReservation)
                ? {
                    label: "Contrat lié",
                    value: "Chargement...",
                    hint: reservationDetailsLoadingById[mobileActionReservation.id]
                      ? "Détails du contrat en cours de chargement"
                      : "Détails du contrat indisponibles",
                  }
              : undefined
          }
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

export default CalendrierPage;
