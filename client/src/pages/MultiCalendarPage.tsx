import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { getBookingSource, isReservationPaymentTracking, type ReservationPaymentTracking } from "@contrats/shared";
import { apiFetch } from "../utils/api";
import { canCurrentUserAccessPage, canCurrentUserViewAmounts, canCurrentUserWritePage } from "../utils/auth";
import { useBookingSourceOptions } from "../utils/bookingSourceOptions";
import { fetchCalendarReservations, type CalendarGite, type CalendarReservation } from "../utils/calendarReservations";
import { formatEuro } from "../utils/format";
import { getGiteColor } from "../utils/giteColors";
import { MAX_TIMELINE_MONTH, MIN_TIMELINE_MONTH, monthKeyForDate, monthRangeDates, timelineToday } from "../utils/monthTimeline";
import { buildCalendarDays, calendarDayOffset, calendarSpan, layoutCalendarStays, shiftCalendarDay, startOfCalendarWeek } from "../utils/multiCalendar";
import { buildPaymentColorMap, getPaymentColorFromMap } from "../utils/paymentColors";
import { getReservationOptionBadges } from "../utils/reservationOptionBadges";
import { getReservationPaymentSummary } from "../utils/reservationPaymentSummary";
import { formatUtcDateKey, parseIsoDateUtc, type SchoolHoliday } from "../utils/schoolHolidays";
import type { Reservation } from "../utils/types";
import DesktopReservationDialog from "./shared/DesktopReservationDialog";
import HelpPopover from "./shared/HelpPopover";
import ReservationOptionBadges from "./shared/ReservationOptionBadges";
import ReservationDetailsDrawer from "./shared/ReservationDetailsDrawer";
import type { ReservationCreation } from "./shared/reservationEditDraft";
import "./multiCalendar.css";

const firstWeek = new Date(Date.UTC(2000, 0, 3));
const lastDate = new Date(Date.UTC(2100, 11, 31));
const lastDayOffset = calendarDayOffset(lastDate, firstWeek);
const dayWidth = 42;
const daysBefore = 14;
const daysAfter = 14;
const zones = ["A", "B", "C"] as const;
const formatRange = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const formatDay = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const formatFullDay = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const formatMonth = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const weekdays = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

type CalendarData = Awaited<ReturnType<typeof fetchCalendarReservations>>;
type LoadedCalendar = { data: CalendarData; from: string; to: string };
type HolidayState = { key: string; from: string; to: string; data?: SchoolHoliday[]; error?: boolean };
type Selection = { anchor: HTMLButtonElement; reservation: CalendarReservation; gite: CalendarGite };
type CalendarDialog =
  | { kind: "create"; anchor: HTMLButtonElement; creation: ReservationCreation }
  | { kind: "stay"; anchor: HTMLButtonElement; selection: Selection };
type CalendarDays = ReturnType<typeof buildCalendarDays>;

function readCalendarDate(value: string | null, fallback: Date) {
  const date = value && parseIsoDateUtc(value);
  return date && date >= firstWeek && date <= lastDate ? date : fallback;
}

function dayClass(day: CalendarDays[number], today: string) {
  return [
    day.weekend && "is-weekend",
    day.weekStart && "is-week-start",
    day.monthStart && "is-month-start",
    day.iso === today && "is-today",
  ].filter(Boolean).join(" ");
}

function spanStyle(first: number, end: number, lane?: number) {
  return {
    gridColumn: `${first + 2} / ${end + 2}`,
    gridRow: lane === undefined ? undefined : lane + 1,
  };
}

function reservationName(reservation: CalendarReservation) {
  return reservation.hote_nom.trim() || (reservation.optionExpiresAt ? "Option" : "Réservation");
}

function moveCalendarFocus(event: KeyboardEvent<HTMLElement>) {
  const { key, target } = event;
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key) || !(target instanceof HTMLButtonElement)) return;
  const row = target.closest(".multi-calendar-property");
  if (!row) return;
  const column = Number(target.dataset.day);
  const vertical = key === "ArrowUp" || key === "ArrowDown";
  const forwards = key === "ArrowRight" || key === "ArrowDown";
  const destination = vertical ? (forwards ? row.nextElementSibling : row.previousElementSibling) : row;
  const candidates = Array.from(destination?.querySelectorAll<HTMLButtonElement>("button[data-day]") ?? [])
    .filter((button) => vertical || (forwards ? Number(button.dataset.day) > column : Number(button.dataset.day) < column))
    .sort((left, right) => Math.abs(Number(left.dataset.day) - column) - Math.abs(Number(right.dataset.day) - column));
  if (!candidates.length) return;
  event.preventDefault();
  candidates[0].focus();
}

function ReservationOverview({ reservation, source }: { reservation: CalendarReservation; source: string }) {
  const { date_entree, date_sortie, nb_adultes, nb_nuits, optionExpiresAt } = reservation;
  const guests = nb_adultes + (reservation.nb_enfants_2_17 ?? 0);
  const badges = getReservationOptionBadges(reservation.options);
  return (
    <>
      <dl>
        <dt>Arrivée</dt><dd>{formatDay.format(parseIsoDateUtc(date_entree)!)}</dd>
        <dt>Départ</dt><dd>{formatDay.format(parseIsoDateUtc(date_sortie)!)}</dd>
      </dl>
      <div className="multi-calendar-popover__meta">
        <span>{nb_nuits} nuit{nb_nuits > 1 ? "s" : ""}</span>
        {guests > 0 && <span>{guests} voyageur{guests > 1 ? "s" : ""}</span>}
        <span>{optionExpiresAt ? `Option jusqu’au ${formatDay.format(new Date(optionExpiresAt))}` : source}</span>
      </div>
      {badges.length > 0 && (
        <ul className="multi-calendar-overview__options" aria-label="Options du séjour">
          {badges.map((badge) => (
            <li key={badge.key}>
              <span aria-hidden="true"><ReservationOptionBadges badges={[badge]} /></span>
              <span>{badge.label}{badge.detail ? " · inclus" : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ReservationPaymentProgress({ reservation }: { reservation: CalendarReservation }) {
  const [tracking, setTracking] = useState<ReservationPaymentTracking | null>();

  useEffect(() => {
    const controller = new AbortController();
    apiFetch<unknown>(`/reservations/${encodeURIComponent(reservation.id)}/payments`, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setTracking(isReservationPaymentTracking(data) ? data : null);
      })
      .catch(() => { if (!controller.signal.aborted) setTracking(null); });
    return () => controller.abort();
  }, [reservation.id]);

  const summary = tracking && getReservationPaymentSummary({ ...reservation, payment_tracking: tracking });
  const amount = summary ? summary.remaining : null;
  const label = summary
    ? summary.review ? "Solde à vérifier"
      : summary.state === "unknown" ? "Paiement non renseigné"
      : summary.state === "paid" ? "Séjour réglé"
      : tracking?.platform ? summary.label : "Reste à payer"
    : tracking === null ? "Solde indisponible" : "Chargement du solde…";

  return (
    <div className="multi-calendar-payment" role="status">
      <div className="multi-calendar-payment__balance">
        <span>{label}</span>
        {amount !== null && <strong>{formatEuro(amount, { minimumFractionDigits: 0 })}</strong>}
      </div>
      {summary && amount !== null && summary.state !== "unknown" && (
        <div className="multi-calendar-payment__track" role="progressbar"
          aria-label="Part du séjour réglée" aria-valuenow={summary.progress}>
          <span style={{ width: `${summary.progress}%` }} />
        </div>
      )}
    </div>
  );
}

function ReservationPopover({ id, selection, source, canViewPayment, onDismiss, onEnter, onLeave }: {
  id: string;
  selection: Selection;
  source: string;
  canViewPayment: boolean;
  onDismiss: () => void;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const { anchor, gite, reservation } = selection;

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    if (element.showPopover) {
      element.setAttribute("popover", "manual");
      element.showPopover();
    }
    const scroll = anchor.closest<HTMLElement>(".multi-calendar-timeline__scroll");
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const bounds = scroll?.getBoundingClientRect();
      const left = scroll && bounds ? bounds.left + parseFloat(getComputedStyle(scroll).scrollPaddingInlineStart) : 0;
      if (!anchor.isConnected || rect.bottom < 0 || rect.top > window.innerHeight ||
          rect.right <= left || rect.left >= (bounds?.right ?? window.innerWidth)) {
        onDismiss();
        return;
      }
      const gutter = 12;
      const { offsetWidth, offsetHeight } = element;
      const below = window.innerHeight - rect.bottom - gutter;
      const above = rect.top - gutter;
      const placeBelow = below >= offsetHeight + 8 || below >= above;
      const top = placeBelow ? rect.bottom + 8 : rect.top - offsetHeight - 8;
      element.dataset.position = placeBelow ? "below" : "above";
      element.style.left = `${Math.max(gutter, Math.min(Math.max(rect.left, left), window.innerWidth - offsetWidth - gutter))}px`;
      element.style.top = `${Math.max(gutter, Math.min(top, window.innerHeight - offsetHeight - gutter))}px`;
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    position();
    const resize = new ResizeObserver(position);
    resize.observe(element);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      resize.disconnect();
      element.hidePopover?.();
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [anchor, onDismiss]);

  return createPortal(
    <div ref={panel} id={id} role="tooltip" className="multi-calendar-popover" onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <div className="multi-calendar-popover__gite">{gite.nom}</div>
      <strong>{reservationName(reservation)}</strong>
      <ReservationOverview reservation={reservation} source={source} />
      {!reservation.optionExpiresAt && canViewPayment && (
        <ReservationPaymentProgress key={reservation.id} reservation={reservation} />
      )}
    </div>,
    document.body,
  );
}

const icons = {
  previous: "m14.5 6-6 6 6 6",
  next: "m9.5 6 6 6-6 6",
  link: "M10 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.6 1.6m2.6 4.1a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.6-1.6",
};

function CalendarIcon({ name }: { name: keyof typeof icons }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]} /></svg>;
}

function HolidayBands({ days, today, state }: {
  days: CalendarDays;
  today: string;
  state: HolidayState | undefined;
}) {
  const tracks = zones.map((zone) => (state?.data ?? [])
    .filter((holiday) => holiday.zone === zone)
    .flatMap((holiday) => {
      const span = calendarSpan(days[0].date, days.length, holiday.start, holiday.end, { inclusiveEnd: true });
      return span ? [{ ...span, holiday }] : [];
    }));
  const hasHolidays = tracks.some((track) => track.length);
  const message = state?.error ? "Vacances scolaires indisponibles" : state?.data ? "Aucune vacance sur cette période" : "Chargement des vacances…";
  return (
    <div className="multi-calendar-holidays">
      <h3>Vacances scolaires</h3>
      {hasHolidays ? zones.map((zone, index) => (
        <div key={zone} className="multi-calendar-grid multi-calendar-holidays__row">
          <span className="multi-calendar-holidays__label" data-zone={zone}>Zone {zone}</span>
          {days.map((day, index) => <span key={day.iso} style={spanStyle(index, index + 1, 0)} className={`multi-calendar-holidays__cell ${dayClass(day, today)}`} aria-hidden="true" />)}
          {tracks[index].map(({ first, end, holiday }) => {
            const startDate = parseIsoDateUtc(holiday.start)!;
            const endDate = parseIsoDateUtc(holiday.end)!;
            const label = `Zone ${zone} · ${holiday.description} · ${formatRange.formatRange(startDate, endDate)}`;
            return (
              <span
                key={`${holiday.start}-${holiday.end}-${holiday.description}`}
                className="multi-calendar-holidays__band"
                data-zone={zone}
                style={{ ...spanStyle(first, end), gridRow: 1 }}
                title={label}
                aria-label={label}
                role="img"
              >
                {end - first > 1 && <span className="multi-calendar-holidays__name">{holiday.description}</span>}
              </span>
            );
          })}
        </div>
      )) : <p>{message}</p>}
    </div>
  );
}

function CalendarBoard({
  days, today, calendar, holidays, firstVisible, canCreate, preview, previewId, onCreate, onSelect, onPreview, onLeave, onBlur,
}: {
  days: CalendarDays;
  today: string;
  calendar: LoadedCalendar;
  holidays?: HolidayState;
  firstVisible: number;
  canCreate: boolean;
  preview: Selection | null;
  previewId: string;
  onCreate: (creation: ReservationCreation, anchor: HTMLButtonElement) => void;
  onSelect: (selection: Selection) => void;
  onPreview: (selection: Selection, delay?: number) => void;
  onLeave: () => void;
  onBlur: () => void;
}) {
  const { data, from, to } = calendar;
  const colors = buildPaymentColorMap(data.sourceColors);
  const gitesById = new Map(data.gites.map((gite) => [gite.id, gite]));
  const reservationsByGite = new Map<string, CalendarReservation[]>();
  for (const reservation of data.reservations) {
    if (!reservation.gite_id) continue;
    const reservations = reservationsByGite.get(reservation.gite_id) ?? [];
    reservations.push(reservation);
    reservationsByGite.set(reservation.gite_id, reservations);
  }
  const isLoaded = (iso: string) => iso >= from && iso <= to;
  return (
    <div onKeyDown={moveCalendarFocus}>
      <div className="multi-calendar-grid multi-calendar-dates">
        <span className="multi-calendar-property-heading">Gîte</span>
        {days.map((day) => (
          <time
            key={day.iso}
            className={`multi-calendar-date ${dayClass(day, today)}`}
            dateTime={day.iso}
            aria-label={formatFullDay.format(day.date)}
            aria-current={day.iso === today ? "date" : undefined}
          >
            <small>{weekdays[day.date.getUTCDay()]}</small>
            <strong>{day.date.getUTCDate()}</strong>
          </time>
        ))}
      </div>
      {data.gites.map((gite) => {
        const { stays, occupied, lanes } = layoutCalendarStays(
          [gite.id, ...(gite.linked_gite_ids ?? [])].flatMap((id) => reservationsByGite.get(id) ?? []),
          days[0].date,
          days.length,
        );
        const firstFreeDay = days.findIndex((day, index) => index >= firstVisible && !occupied.has(index) && isLoaded(day.iso));
        return (
          <div
            className="multi-calendar-grid multi-calendar-property"
            key={gite.id}
            style={{ "--gite-color": getGiteColor(gite), "--calendar-lanes": lanes } as CSSProperties}
          >
            <div className="multi-calendar-property__name" title={gite.nom} style={{ gridRow: `1 / span ${lanes}` }}>
              <span aria-hidden="true" /><strong>{gite.nom}</strong>
            </div>
            {days.map((day, index) => {
              const loaded = isLoaded(day.iso);
              const className = `multi-calendar-night ${dayClass(day, today)}${loaded ? "" : " is-loading"}`;
              const style = { ...spanStyle(index * 2, (index + 1) * 2), gridRow: `1 / span ${lanes}` };
              return canCreate && loaded && !occupied.has(index) ? (
                <button key={day.iso} type="button" className={className} style={style}
                  aria-haspopup="dialog"
                  aria-label={`Réserver ${gite.nom} le ${formatFullDay.format(day.date)}`}
                  data-day={index}
                  tabIndex={index === firstFreeDay ? 0 : -1}
                  onClick={(event) => onCreate({
                    giteId: gite.id, giteName: gite.nom, entry: day.iso, exit: formatUtcDateKey(shiftCalendarDay(day.date, 1)),
                  }, event.currentTarget)}
                ><span aria-hidden="true">+</span></button>
              ) : <span aria-hidden="true" key={day.iso} className={className} style={style} />;
            })}
            {stays.map(({ reservation, first, end, lane, continuesBefore, continuesAfter }) => {
              const origin = reservation.gite_id ? gitesById.get(reservation.gite_id) : undefined;
              const style = spanStyle(first * 2, end * 2, lane);
              const firstDay = Math.floor(first);
              if (origin && origin.id !== gite.id) {
                const cause = reservation.optionExpiresAt ? "Option" : "Réservation";
                const label = `${gite.nom} indisponible · ${cause} sur ${origin.nom} · du ${formatDay.format(parseIsoDateUtc(reservation.date_entree)!)} au ${formatDay.format(parseIsoDateUtc(reservation.date_sortie)!)}`;
                return (
                  <button
                    key={reservation.id}
                    type="button"
                    className={`multi-calendar-stay multi-calendar-stay--linked${continuesBefore ? " continues-before" : ""}${continuesAfter ? " continues-after" : ""}`}
                    style={style}
                    data-day={firstDay}
                    tabIndex={end <= firstVisible ? -1 : undefined}
                    aria-haspopup="dialog"
                    aria-label={label}
                    title={label}
                    onClick={(event) => onSelect({ anchor: event.currentTarget, reservation, gite: origin })}
                  >
                    <CalendarIcon name="link" />
                    <span className="multi-calendar-stay__name">{origin.nom}</span>
                  </button>
                );
              }
              const name = reservationName(reservation);
              const guests = reservation.nb_adultes + (reservation.nb_enfants_2_17 ?? 0);
              const badges = getReservationOptionBadges(reservation.options);
              const optionLabel = badges.length ? `, options : ${badges.map((badge) => badge.label).join(", ")}` : "";
              const previewed = preview?.reservation.id === reservation.id;
              const selectedStay = (anchor: HTMLButtonElement): Selection => ({ anchor, reservation, gite });
              return (
                <button
                  key={reservation.id}
                  type="button"
                  className={`multi-calendar-stay${reservation.optionExpiresAt ? " is-option" : ""}${continuesBefore ? " continues-before" : ""}${continuesAfter ? " continues-after" : ""}${previewed ? " is-previewed" : ""}`}
                  style={{
                    ...style,
                    "--stay-color": reservation.optionExpiresAt ? "var(--primary)" : getPaymentColorFromMap(getBookingSource(reservation), colors),
                  } as CSSProperties}
                  aria-haspopup="dialog"
                  aria-describedby={previewed ? previewId : undefined}
                  aria-label={`${name}, ${gite.nom}, ${reservation.optionExpiresAt ? "option" : "réservation"}, arrivée le ${formatDay.format(parseIsoDateUtc(reservation.date_entree)!)}, départ le ${formatDay.format(parseIsoDateUtc(reservation.date_sortie)!)}${optionLabel}`}
                  data-day={firstDay}
                  tabIndex={end <= firstVisible ? -1 : undefined}
                  data-reservation-id={reservation.id}
                  onPointerEnter={(event) => {
                    if (event.pointerType === "mouse") onPreview(selectedStay(event.currentTarget));
                  }}
                  onPointerLeave={(event) => {
                    if (event.pointerType === "mouse") onLeave();
                  }}
                  onFocus={(event) => {
                    if (event.currentTarget.matches(":focus-visible")) onPreview(selectedStay(event.currentTarget), 0);
                  }}
                  onBlur={onBlur}
                  onClick={(event) => onSelect(selectedStay(event.currentTarget))}
                >
                  <span className="multi-calendar-stay__name">{name}</span>
                  {guests > 0 && end - first >= 3 && <small className="multi-calendar-stay__guests" aria-hidden="true">×{guests}</small>}
                  {badges.length > 0 && (
                    <span className="multi-calendar-stay__options" data-count={badges.length} aria-hidden="true">
                      <ReservationOptionBadges badges={badges} />
                      <span className="multi-calendar-stay__option-count" data-total={badges.length} data-extra={badges.length - 2} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        );
      })}
      <HolidayBands days={days} today={today} state={holidays} />
    </div>
  );
}

export default function MultiCalendarPage({ smsEnabled, interventionsEnabled }: { smsEnabled: boolean; interventionsEnabled: boolean }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const today = timelineToday();
  const todayIso = formatUtcDateKey(today);
  const date = readCalendarDate(params.get("date"), today);
  const requestedDay = calendarDayOffset(date, firstWeek);
  const [visibleDay, setVisibleDay] = useState(requestedDay);
  const visibleDate = shiftCalendarDay(firstWeek, visibleDay);
  const visibleMonth = monthKeyForDate(visibleDate);
  const headingId = useId();
  const timelineScroll = useRef<HTMLDivElement>(null);
  const scrollTimer = useRef<number>();
  const [viewportDays, setViewportDays] = useState(7);
  const quarterStart = visibleMonth - (visibleMonth % 3);
  // Keep the whole viewport loaded, including when a wide screen spans more than a month.
  const firstMonth = Math.max(MIN_TIMELINE_MONTH, quarterStart - 1);
  const lastMonth = Math.min(MAX_TIMELINE_MONTH, quarterStart + (viewportDays >= 28 ? 4 : 3));
  const key = `${firstMonth}:${lastMonth}`;
  const [calendar, setCalendar] = useState<LoadedCalendar>();
  const [errorKey, setErrorKey] = useState<string>();
  const [holidayState, setHolidays] = useState<HolidayState>();
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState<Selection | null>(null);
  const previewId = useId();
  const previewTimer = useRef<number>();
  const [dialog, setDialog] = useState<CalendarDialog | null>(null);
  const savedId = useRef<string>();
  const sources = useBookingSourceOptions();
  const { from: holidayFrom, to: holidayTo } = monthRangeDates({ first: firstMonth, last: lastMonth });
  const visibleIso = formatUtcDateKey(visibleDate);
  const displayedHolidays = holidayState?.key === holidayFrom + holidayTo ||
    (holidayState?.data && holidayState.from <= visibleIso && visibleIso <= holidayState.to)
    ? holidayState : undefined;
  const data = calendar?.data;
  const calendarError = errorKey === key;
  const visibleRangeEnd = formatUtcDateKey(shiftCalendarDay(firstWeek, Math.min(lastDayOffset, visibleDay + viewportDays)));
  const loadingVisibleDates = calendar && (visibleIso < calendar.from || visibleRangeEnd > calendar.to);
  const canViewPayment = canCurrentUserViewAmounts() && canCurrentUserAccessPage("reservations");
  const canCreate = canCurrentUserWritePage("reservations") && canCurrentUserAccessPage("gites") && canViewPayment;

  useLayoutEffect(() => {
    const scroll = timelineScroll.current;
    if (!scroll) return;
    const measure = () => {
      const labelWidth = parseFloat(getComputedStyle(scroll).scrollPaddingInlineStart);
      setViewportDays(Math.max(1, Math.ceil((scroll.clientWidth - labelWidth) / dayWidth)));
    };
    const scrollWithShift = (event: WheelEvent) => {
      if (!event.shiftKey || event.ctrlKey || event.deltaX || !event.deltaY) return;
      event.preventDefault();
      const scale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? dayWidth
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? scroll.clientWidth : 1;
      scroll.scrollLeft += event.deltaY * scale;
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(scroll);
    scroll.addEventListener("wheel", scrollWithShift, { passive: false });
    return () => {
      scroll.removeEventListener("wheel", scrollWithShift);
      resize.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const scroll = timelineScroll.current;
    if (!scroll) return;
    if (Math.floor(scroll.scrollLeft / dayWidth) !== requestedDay) {
      scroll.scrollLeft = requestedDay * dayWidth;
    }
    setVisibleDay(requestedDay);
    return () => window.clearTimeout(scrollTimer.current);
  }, [requestedDay]);

  function rememberVisibleDate() {
    const scroll = timelineScroll.current;
    if (!scroll) return;
    const nextDay = Math.max(0, Math.min(lastDayOffset, Math.floor(scroll.scrollLeft / dayWidth)));
    setVisibleDay(nextDay);
    window.clearTimeout(scrollTimer.current);
    if (nextDay === requestedDay) return;
    scrollTimer.current = window.setTimeout(() => {
      const nextParams = new URLSearchParams(params);
      nextParams.set("date", formatUtcDateKey(shiftCalendarDay(firstWeek, nextDay)));
      setParams(nextParams, { replace: true });
    }, 250);
  }

  const clearPreviewTimer = useCallback(() => window.clearTimeout(previewTimer.current), []);
  const dismissPreview = useCallback(() => {
    clearPreviewTimer();
    setPreview(null);
  }, [clearPreviewTimer]);
  useEffect(() => clearPreviewTimer, [clearPreviewTimer]);

  function showPreview(selection: Selection, delay = 140) {
    clearPreviewTimer();
    if (dialog) return;
    previewTimer.current = window.setTimeout(() => setPreview(selection), delay);
  }

  function leavePreview() {
    clearPreviewTimer();
    previewTimer.current = window.setTimeout(dismissPreview, 140);
  }

  function openStay(selection: Selection) {
    dismissPreview();
    savedId.current = undefined;
    if (selection.reservation.optionExpiresAt && canCurrentUserAccessPage("booking_requests")) {
      navigate(`/demandes/${encodeURIComponent(selection.reservation.id.slice("option:".length))}`);
      return;
    }
    setDialog({ kind: "stay", anchor: selection.anchor, selection });
  }

  function closeDialog() {
    const anchor = dialog?.anchor;
    setDialog(null);
    window.requestAnimationFrame(() => {
      const replacement = savedId.current && document.querySelector<HTMLElement>(
        `.multi-calendar-stay[data-reservation-id="${CSS.escape(savedId.current)}"]`,
      );
      const target = anchor?.isConnected ? anchor : replacement || document.querySelector<HTMLElement>(".multi-calendar-page h1");
      target?.focus({ preventScroll: true });
    });
  }

  const refreshCalendar = (reservation: Reservation) => {
    savedId.current = reservation.id;
    setRevision((value) => value + 1);
  };

  useEffect(() => {
    const controller = new AbortController();
    const range = { first: firstMonth, last: lastMonth };
    fetchCalendarReservations(range, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setCalendar({ data, ...monthRangeDates(range) });
        setErrorKey(undefined);
      })
      .catch(() => {
        if (!controller.signal.aborted) setErrorKey(key);
      });
    return () => controller.abort();
  }, [key, firstMonth, lastMonth, revision]);

  useEffect(() => {
    const controller = new AbortController();
    const key = holidayFrom + holidayTo;
    const range = { from: holidayFrom, to: holidayTo };
    Promise.all(zones.map((zone) => {
      const query = new URLSearchParams({ ...range, zone });
      return apiFetch<SchoolHoliday[]>(`/school-holidays?${query}`, { signal: controller.signal });
    }))
      .then((rows) => { if (!controller.signal.aborted) setHolidays({ key, ...range, data: rows.flat() }); })
      .catch(() => { if (!controller.signal.aborted) setHolidays({ key, ...range, error: true }); });
    return () => controller.abort();
  }, [holidayFrom, holidayTo]);

  useEffect(() => {
    if (!data) return;
    const nextExpiration = data.reservations.reduce((soonest, stay) =>
      stay.optionExpiresAt ? Math.min(soonest, Date.parse(stay.optionExpiresAt)) : soonest, Infinity);
    if (!Number.isFinite(nextExpiration)) return;
    const timer = window.setTimeout(() => {
      setCalendar((current) => current?.data === data ? {
        ...current,
        data: { ...data, reservations: data.reservations.filter((stay) => !stay.optionExpiresAt || Date.parse(stay.optionExpiresAt) > Date.now()) },
      } : current);
      setPreview((current) => current?.reservation.optionExpiresAt && Date.parse(current.reservation.optionExpiresAt) <= Date.now() ? null : current);
    }, Math.min(Math.max(0, nextExpiration - Date.now() + 1), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [data]);

  const visibleWeek = startOfCalendarWeek(visibleDate);
  const offset = Math.max(0, calendarDayOffset(visibleWeek, firstWeek) - daysBefore);
  const length = Math.min(daysBefore + 7 + viewportDays + daysAfter, lastDayOffset - offset + 1);
  const days = useMemo(
    () => buildCalendarDays(shiftCalendarDay(firstWeek, offset), length),
    [offset, length],
  );
  const monthStarts = days.flatMap((day, index) => index === 0 || day.monthStart ? [index] : []);

  function goTo(next: Date) {
    dismissPreview();
    const target = next < firstWeek ? firstWeek : next > lastDate ? lastDate : next;
    window.clearTimeout(scrollTimer.current);
    if (timelineScroll.current) timelineScroll.current.scrollLeft = calendarDayOffset(target, firstWeek) * dayWidth;
    setParams({ date: formatUtcDateKey(target) }, { replace: true });
  }

  const step = Math.max(7, Math.floor(viewportDays / 7) * 7);
  const previous = shiftCalendarDay(visibleDate, -step);
  const next = shiftCalendarDay(visibleDate, step);
  const boardProps = {
    today: todayIso,
    holidays: displayedHolidays,
    canCreate,
    preview,
    previewId,
    onCreate: (creation: ReservationCreation, anchor: HTMLButtonElement) => {
      dismissPreview();
      savedId.current = undefined;
      setDialog({ kind: "create", creation, anchor });
    },
    onSelect: openStay,
    onPreview: showPreview,
    onLeave: leavePreview,
    onBlur: dismissPreview,
  };
  const calendarStatus = calendarError ? (
    <div className="multi-calendar-state" role="alert">
      {data ? "Impossible de charger les autres dates." : "Impossible de charger le multicalendrier."}
      <button type="button" onClick={() => {
        setErrorKey(undefined);
        setRevision((value) => value + 1);
      }}>Réessayer</button>
    </div>
  ) : !data || loadingVisibleDates ? (
    <div className="multi-calendar-state" role="status">Chargement du multicalendrier…</div>
  ) : !data.gites.length ? (
    <div className="multi-calendar-state">Aucun gîte à afficher.</div>
  ) : null;
  return (
    <div className="multi-calendar-page">
      <header className="multi-calendar-page__header">
        <div className="multi-calendar-page__title">
          <h1 tabIndex={-1}>Multicalendrier</h1>
          <HelpPopover label="Multicalendrier">
            Faites défiler les dates horizontalement au doigt, au pavé tactile ou avec Maj et la molette.
            Le titre de chaque mois suit le trait rouge du premier jour, puis se cale à gauche des dates.
            Les bandes commencent au milieu du jour d’arrivée et se terminent au milieu du jour de départ.
            Survolez une réservation pour un aperçu{canViewPayment ? " du séjour et de son paiement" : ""}. Cliquez ou touchez pour ouvrir la fiche{canCreate ? ", ou choisissez une nuit libre pour réserver." : "."} Les bandes hachurées avec une icône de lien ouvrent le séjour qui bloque l’hébergement. Les flèches du clavier parcourent la grille.
          </HelpPopover>
        </div>
        <div className="multi-calendar-controls" aria-label="Période affichée">
          <div className="multi-calendar-controls__step">
            <button type="button" className="multi-calendar-icon" disabled={visibleDay === 0} aria-label="Période précédente" onClick={() => goTo(previous)}><CalendarIcon name="previous" /></button>
            <button type="button" onClick={() => goTo(today)}>Aujourd’hui</button>
            <button type="button" className="multi-calendar-icon" disabled={visibleDay === lastDayOffset} aria-label="Période suivante" onClick={() => goTo(next)}><CalendarIcon name="next" /></button>
          </div>
          <label className="multi-calendar-controls__date">
            <input
              type="date"
              aria-label="Aller à une date"
              title="Aller à une date"
              value={visibleIso}
              min={formatUtcDateKey(firstWeek)}
              max={formatUtcDateKey(lastDate)}
              onChange={(event) => goTo(readCalendarDate(event.target.value, date))}
            />
          </label>
        </div>
      </header>

      {data && data.gites.length > 0 && (
        <div className="multi-calendar-legend" aria-label="Légende">
          <span><i aria-hidden="true" /> Réservation</span>
          <span><i aria-hidden="true" /> Option</span>
          <span><i aria-hidden="true" /> Week-end</span>
          <span className="multi-calendar-legend__linked"><i aria-hidden="true" /> Bloqué par un hébergement lié</span>
        </div>
      )}

      <div className="multi-calendar-timeline" style={{
        "--calendar-day-width": `${dayWidth}px`,
        "--calendar-last-day": lastDayOffset,
      } as CSSProperties}>
        <div className="multi-calendar-timeline__scroll" ref={timelineScroll} onScroll={rememberVisibleDate}
          tabIndex={0} role="region" aria-labelledby={headingId}>
          <div className="multi-calendar-timeline__track">
            <div className="multi-calendar-board" style={{
              "--calendar-days": days.length,
              "--calendar-offset": offset,
            } as CSSProperties}>
              <div className="multi-calendar-grid multi-calendar-months">
                <span className="multi-calendar-months__spacer" aria-hidden="true" />
                {monthStarts.map((start, index) => {
                  const end = monthStarts[index + 1] ?? days.length;
                  const { date, iso } = days[start];
                  const isVisibleMonth = monthKeyForDate(date) === visibleMonth;
                  return (
                    <div className="multi-calendar-month" key={iso.slice(0, 7)} style={spanStyle(start, end)}>
                      <h2 id={isVisibleMonth ? headingId : undefined}>{formatMonth.format(date)}</h2>
                    </div>
                  );
                })}
              </div>
              {calendar && calendar.data.gites.length > 0 && (
                <CalendarBoard {...boardProps} days={days} calendar={calendar} firstVisible={visibleDay - offset} />
              )}
            </div>
          </div>
        </div>
        {calendarStatus}
      </div>

      {preview && (
        <ReservationPopover
          id={previewId}
          selection={preview}
          source={sources.label(getBookingSource(preview.reservation))}
          canViewPayment={canViewPayment}
          onDismiss={dismissPreview}
          onEnter={clearPreviewTimer}
          onLeave={leavePreview}
        />
      )}
      {dialog?.kind === "create" ? (
        <DesktopReservationDialog
          smsEnabled={smsEnabled}
          interventionsEnabled={interventionsEnabled}
          onDeleted={() => {
            closeDialog();
            setRevision((value) => value + 1);
          }}
          creation={dialog.creation}
          onClose={closeDialog}
          onSaved={refreshCalendar}
        />
      ) : dialog?.selection.reservation.optionExpiresAt ? (
        <ReservationDetailsDrawer
          open
          variant="dialog"
          className="multi-calendar-option-dialog"
          title={reservationName(dialog.selection.reservation)}
          eyebrow="Option"
          summary={[dialog.selection.gite.nom]}
          onClose={closeDialog}
        >
          <ReservationOverview reservation={dialog.selection.reservation} source="" />
        </ReservationDetailsDrawer>
      ) : dialog ? (
        <DesktopReservationDialog
          smsEnabled={smsEnabled}
          interventionsEnabled={interventionsEnabled}
          onDeleted={() => {
            closeDialog();
            setRevision((value) => value + 1);
          }}
          reservations={[{ label: "Séjour", reservation: { ...dialog.selection.reservation, gite: dialog.selection.gite } }]}
          initialReservationId={dialog.selection.reservation.id}
          onClose={closeDialog}
          onSaved={refreshCalendar}
        />
      ) : null}
    </div>
  );
}
