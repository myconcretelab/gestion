import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { getBookingSource } from "@contrats/shared";
import { apiFetch } from "../utils/api";
import { canCurrentUserAccessPage, canCurrentUserViewAmounts, canCurrentUserWritePage } from "../utils/auth";
import { useBookingSourceOptions } from "../utils/bookingSourceOptions";
import { fetchCalendarReservations, type CalendarGite, type CalendarReservation } from "../utils/calendarReservations";
import { getGiteColor } from "../utils/giteColors";
import { monthKeyForDate, timelineToday } from "../utils/monthTimeline";
import { buildCalendarDays, calendarSpan, layoutCalendarStays, shiftCalendarDay, startOfCalendarWeek } from "../utils/multiCalendar";
import { buildPaymentColorMap, getPaymentColorFromMap } from "../utils/paymentColors";
import { getReservationOptionBadges } from "../utils/reservationOptionBadges";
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
const zones = ["A", "B", "C"] as const;
const formatRange = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const formatDay = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const formatFullDay = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const formatMonth = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const weekdays = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

type CalendarData = Awaited<ReturnType<typeof fetchCalendarReservations>>;
type DataState<T> = { key: string; data?: T; error?: boolean };
type Selection = { anchor: HTMLButtonElement; boardId: string; reservation: CalendarReservation; gite: CalendarGite };
type CalendarDialog =
  | { kind: "create"; anchor: HTMLButtonElement; creation: ReservationCreation }
  | { kind: "stay"; anchor: HTMLButtonElement; selection: Selection };
type CalendarDays = ReturnType<typeof buildCalendarDays>;

function useDaysPerBoard() {
  const size = () => {
    if (window.matchMedia("(min-width: 1280px)").matches) return 28;
    if (window.matchMedia("(min-width: 970px)").matches) return 21;
    if (window.matchMedia("(min-width: 690px)").matches) return 14;
    return 7;
  };
  const [count, setCount] = useState(size);
  useEffect(() => {
    const resize = () => setCount(size());
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  return count;
}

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

function ReservationPopover({ id, selection, source, onDismiss, onEnter, onLeave }: {
  id: string;
  selection: Selection;
  source: string;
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
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      if (!anchor.isConnected || rect.bottom < 0 || rect.top > window.innerHeight) {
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
      element.style.left = `${Math.max(gutter, Math.min(rect.left, window.innerWidth - offsetWidth - gutter))}px`;
      element.style.top = `${Math.max(gutter, Math.min(top, window.innerHeight - offsetHeight - gutter))}px`;
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    position();
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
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
  state: DataState<SchoolHoliday[]> | undefined;
}) {
  const tracks = zones.map((zone) => (state?.data ?? [])
    .filter((holiday) => holiday.zone === zone)
    .flatMap((holiday) => {
      const span = calendarSpan(days[0].date, days.length, holiday.start, holiday.end, true);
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
              >{end - first > 1 ? holiday.description : ""}</span>
            );
          })}
        </div>
      )) : <p>{message}</p>}
    </div>
  );
}

function CalendarBoard({
  days, today, data, holidays, canCreate, preview, previewId, onCreate, onSelect, onPreview, onLeave, onBlur,
}: {
  days: CalendarDays;
  today: string;
  data: CalendarData;
  holidays?: DataState<SchoolHoliday[]>;
  canCreate: boolean;
  preview: Selection | null;
  previewId: string;
  onCreate: (creation: ReservationCreation, anchor: HTMLButtonElement) => void;
  onSelect: (selection: Selection) => void;
  onPreview: (selection: Selection, delay?: number) => void;
  onLeave: () => void;
  onBlur: () => void;
}) {
  const titleId = useId();
  const months = days.flatMap((day, index) => index === 0 || day.monthStart ? [{ date: day.date, index }] : []);
  const colors = buildPaymentColorMap(data.sourceColors);
  const gitesById = new Map(data.gites.map((gite) => [gite.id, gite]));
  const reservationsByGite = new Map<string, CalendarReservation[]>();
  for (const reservation of data.reservations) {
    if (!reservation.gite_id) continue;
    const reservations = reservationsByGite.get(reservation.gite_id) ?? [];
    reservations.push(reservation);
    reservationsByGite.set(reservation.gite_id, reservations);
  }
  const rangeLabel = formatRange.formatRange(days[0].date, days[days.length - 1].date);
  return (
    <section className="multi-calendar-board" aria-labelledby={titleId} onKeyDown={moveCalendarFocus} style={{ "--calendar-days": days.length } as CSSProperties}>
      <div className="multi-calendar-board__heading">
        <h2 id={titleId}>{rangeLabel}</h2>
      </div>
      <div className="multi-calendar-grid multi-calendar-months" aria-hidden="true">
        {months.map(({ date, index }, position) => (
          <span key={index} style={spanStyle(index, months[position + 1]?.index ?? days.length)}>{formatMonth.format(date)}</span>
        ))}
      </div>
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
        const firstFreeDay = days.findIndex((_, index) => !occupied.has(index));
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
              const className = `multi-calendar-night ${dayClass(day, today)}`;
              const style = { gridColumn: index + 2, gridRow: `1 / span ${lanes}` };
              return canCreate && !occupied.has(index) ? (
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
              if (origin && origin.id !== gite.id) {
                const cause = reservation.optionExpiresAt ? "Option" : "Réservation";
                const label = `${gite.nom} indisponible · ${cause} sur ${origin.nom} · du ${formatDay.format(parseIsoDateUtc(reservation.date_entree)!)} au ${formatDay.format(parseIsoDateUtc(reservation.date_sortie)!)}`;
                return (
                  <button
                    key={reservation.id}
                    type="button"
                    className={`multi-calendar-stay multi-calendar-stay--linked${continuesBefore ? " continues-before" : ""}${continuesAfter ? " continues-after" : ""}`}
                    style={spanStyle(first, end, lane)}
                    data-day={first}
                    aria-haspopup="dialog"
                    aria-label={label}
                    title={label}
                    onClick={(event) => onSelect({ anchor: event.currentTarget, boardId: titleId, reservation, gite: origin })}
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
              const previewed = preview?.boardId === titleId && preview.reservation.id === reservation.id;
              const selectedStay = (anchor: HTMLButtonElement): Selection => ({ anchor, boardId: titleId, reservation, gite });
              return (
                <button
                  key={reservation.id}
                  type="button"
                  className={`multi-calendar-stay${reservation.optionExpiresAt ? " is-option" : ""}${continuesBefore ? " continues-before" : ""}${continuesAfter ? " continues-after" : ""}${previewed ? " is-previewed" : ""}`}
                  style={{
                    ...spanStyle(first, end, lane),
                    "--stay-color": reservation.optionExpiresAt ? "var(--primary)" : getPaymentColorFromMap(getBookingSource(reservation), colors),
                  } as CSSProperties}
                  aria-haspopup="dialog"
                  aria-describedby={previewed ? previewId : undefined}
                  aria-label={`${name}, ${gite.nom}, ${reservation.optionExpiresAt ? "option" : "réservation"}, arrivée le ${formatDay.format(parseIsoDateUtc(reservation.date_entree)!)}, départ le ${formatDay.format(parseIsoDateUtc(reservation.date_sortie)!)}${optionLabel}`}
                  data-day={first}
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
    </section>
  );
}

export default function MultiCalendarPage({ smsEnabled }: { smsEnabled: boolean }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const daysPerBoard = useDaysPerBoard();
  const today = timelineToday();
  const todayIso = formatUtcDateKey(today);
  const date = readCalendarDate(params.get("date"), today);
  const start = startOfCalendarWeek(date);
  const second = shiftCalendarDay(start, daysPerBoard);
  const last = shiftCalendarDay(second, daysPerBoard - 1);
  const firstMonth = monthKeyForDate(start);
  const lastMonth = monthKeyForDate(last);
  const key = `${firstMonth}:${lastMonth}`;
  const startIso = formatUtcDateKey(start);
  const lastIso = formatUtcDateKey(last);
  const [calendar, setCalendar] = useState<DataState<CalendarData>>();
  const [holidayState, setHolidays] = useState<DataState<SchoolHoliday[]>>();
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState<Selection | null>(null);
  const previewId = useId();
  const previewTimer = useRef<number>();
  const [dialog, setDialog] = useState<CalendarDialog | null>(null);
  const savedId = useRef<string>();
  const sources = useBookingSourceOptions();
  const displayedHolidays = holidayState?.key === startIso + lastIso ? holidayState : undefined;
  const displayedCalendar = calendar?.key === key ? calendar : undefined;
  const data = displayedCalendar?.data;
  const canCreate = canCurrentUserWritePage("reservations") && canCurrentUserAccessPage("gites") && canCurrentUserViewAmounts();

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
    fetchCalendarReservations({ first: firstMonth, last: lastMonth }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setCalendar({ key, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setCalendar({ key, error: true });
      });
    return () => controller.abort();
  }, [key, firstMonth, lastMonth, revision]);

  useEffect(() => {
    const controller = new AbortController();
    const key = startIso + lastIso;
    Promise.all(zones.map((zone) => {
      const query = new URLSearchParams({ from: startIso, to: lastIso, zone });
      return apiFetch<SchoolHoliday[]>(`/school-holidays?${query}`, { signal: controller.signal });
    }))
      .then((rows) => { if (!controller.signal.aborted) setHolidays({ key, data: rows.flat() }); })
      .catch(() => { if (!controller.signal.aborted) setHolidays({ key, error: true }); });
    return () => controller.abort();
  }, [startIso, lastIso]);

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

  const boards = useMemo(() => {
    const first = parseIsoDateUtc(startIso)!;
    return [first, shiftCalendarDay(first, daysPerBoard)].map((start) => buildCalendarDays(start, daysPerBoard));
  }, [startIso, daysPerBoard]);

  function goTo(next: Date) {
    dismissPreview();
    const target = next < firstWeek ? firstWeek : next > lastDate ? lastDate : next;
    setParams({ date: formatUtcDateKey(target) }, { replace: true });
  }

  function openInReservations(reservation: Reservation) {
    const query = new URLSearchParams({ focus: reservation.id, year: reservation.date_entree.slice(0, 4) });
    if (reservation.gite_id) query.set("tab", reservation.gite_id);
    navigate(`/reservations?${query}#reservation-${encodeURIComponent(reservation.id)}`);
  }

  const previous = shiftCalendarDay(start, -2 * daysPerBoard);
  const next = shiftCalendarDay(start, 2 * daysPerBoard);
  return (
    <div className="multi-calendar-page">
      <header className="multi-calendar-page__header">
        <div className="multi-calendar-page__title">
          <h1 tabIndex={-1}>Multicalendrier</h1>
          <HelpPopover label="Multicalendrier">
            Survolez une réservation pour un aperçu. Cliquez ou touchez pour ouvrir la fiche{canCreate ? ", ou choisissez une nuit libre pour réserver." : "."} Les bandes hachurées avec une icône de lien ouvrent le séjour qui bloque l’hébergement. Les flèches du clavier parcourent la grille.
          </HelpPopover>
        </div>
        <div className="multi-calendar-controls" aria-label="Période affichée">
          <div className="multi-calendar-controls__step">
            <button type="button" className="multi-calendar-icon" disabled={start <= firstWeek} aria-label="Période précédente" onClick={() => goTo(previous)}><CalendarIcon name="previous" /></button>
            <button type="button" onClick={() => goTo(today)}>Aujourd’hui</button>
            <button type="button" className="multi-calendar-icon" disabled={next > lastDate} aria-label="Période suivante" onClick={() => goTo(next)}><CalendarIcon name="next" /></button>
          </div>
          <label className="multi-calendar-controls__date">
            <input
              type="date"
              aria-label="Aller à une date"
              title="Aller à une date"
              value={formatUtcDateKey(date)}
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

      {displayedCalendar?.error ? (
        <div className="multi-calendar-state" role="alert">
          Impossible de charger le multicalendrier.
          <button type="button" onClick={() => {
            setCalendar(undefined);
            setRevision((value) => value + 1);
          }}>Réessayer</button>
        </div>
      ) : !data ? (
        <div className="multi-calendar-state" role="status">Chargement du multicalendrier…</div>
      ) : !data.gites.length ? (
        <div className="multi-calendar-state">Aucun gîte à afficher.</div>
      ) : boards.map((days) => (
        <CalendarBoard
          key={days[0].iso}
          days={days}
          today={todayIso}
          data={data}
          holidays={displayedHolidays}
          canCreate={canCreate}
          preview={preview}
          previewId={previewId}
          onCreate={(creation, anchor) => {
            dismissPreview();
            savedId.current = undefined;
            setDialog({ kind: "create", creation, anchor });
          }}
          onSelect={openStay}
          onPreview={showPreview}
          onLeave={leavePreview}
          onBlur={dismissPreview}
        />
      ))}

      {preview && (
        <ReservationPopover
          id={previewId}
          selection={preview}
          source={sources.label(getBookingSource(preview.reservation))}
          onDismiss={dismissPreview}
          onEnter={clearPreviewTimer}
          onLeave={leavePreview}
        />
      )}
      {dialog?.kind === "create" ? (
        <DesktopReservationDialog
          smsEnabled={smsEnabled}
          onDeleted={() => {
            closeDialog();
            setRevision((value) => value + 1);
          }}
          creation={dialog.creation}
          onClose={closeDialog}
          onOpenReservation={openInReservations}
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
          onDeleted={() => {
            closeDialog();
            setRevision((value) => value + 1);
          }}
          reservations={[{ label: "Séjour", reservation: { ...dialog.selection.reservation, gite: dialog.selection.gite } }]}
          initialReservationId={dialog.selection.reservation.id}
          onClose={closeDialog}
          onOpenReservation={openInReservations}
          onSaved={refreshCalendar}
        />
      ) : null}
    </div>
  );
}
