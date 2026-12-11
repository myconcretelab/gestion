import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getBookingSource } from "@contrats/shared";
import { apiFetch } from "../utils/api";
import { canCurrentUserAccessPage, canCurrentUserViewAmounts, canCurrentUserWritePage } from "../utils/auth";
import { useBookingSourceOptions } from "../utils/bookingSourceOptions";
import { fetchCalendarReservations, type CalendarGite, type CalendarReservation } from "../utils/calendarReservations";
import { getGiteColor } from "../utils/giteColors";
import { monthKeyForDate, timelineToday } from "../utils/monthTimeline";
import { buildCalendarDays, calendarSpan, layoutCalendarStays, shiftCalendarDay, startOfCalendarWeek } from "../utils/multiCalendar";
import { buildPaymentColorMap, getPaymentColorFromMap } from "../utils/paymentColors";
import { formatUtcDateKey, parseIsoDateUtc, type SchoolHoliday } from "../utils/schoolHolidays";
import type { Reservation } from "../utils/types";
import DesktopReservationDialog from "./shared/DesktopReservationDialog";
import HelpPopover from "./shared/HelpPopover";
import "./multiCalendar.css";

const CreateDialog = lazy(() => import("./MobileReservationEditorPage").then(
  (module) => ({ default: module.CalendarReservationCreateDialog }),
));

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
type Creation = { giteId: string; entry: string; exit: string };
type Selection = { anchor: HTMLButtonElement; boardId: string; reservation: CalendarReservation; gite: CalendarGite };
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

function ReservationPopover({ selection, source, onDismiss, onOpen, optionHref }: {
  selection: Selection;
  source: string;
  onDismiss: () => void;
  onOpen: () => void;
  optionHref?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const { anchor, gite, reservation } = selection;
  const { date_entree, date_sortie, nb_adultes, nb_nuits, optionExpiresAt } = reservation;
  const guests = nb_adultes + (reservation.nb_enfants_2_17 ?? 0);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    element.setAttribute("popover", "auto");
    element.showPopover();
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const bounds = element.getBoundingClientRect();
      const gutter = 12;
      const below = window.innerHeight - rect.bottom - gutter;
      const above = rect.top - gutter;
      const top = below >= bounds.height + 8 || below >= above ? rect.bottom + 8 : rect.top - bounds.height - 8;
      element.style.left = `${Math.max(gutter, Math.min(rect.left, window.innerWidth - bounds.width - gutter))}px`;
      element.style.top = `${Math.max(gutter, Math.min(top, window.innerHeight - bounds.height - gutter))}px`;
    };
    position();
    element.querySelector<HTMLElement>("button, a")?.focus({ preventScroll: true });
    const onToggle = () => {
      if (!element.matches(":popover-open")) onDismiss();
    };
    element.addEventListener("toggle", onToggle);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      element.removeEventListener("toggle", onToggle);
      element.hidePopover();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [anchor, onDismiss]);

  return (
    <div ref={panel} role="dialog" aria-labelledby={titleId} className="multi-calendar-popover">
      <div className="multi-calendar-popover__heading">
        <div>
          <div className="multi-calendar-popover__gite">{gite.nom}</div>
          <strong id={titleId}>{reservationName(reservation)}</strong>
        </div>
        <button type="button" className="multi-calendar-icon" aria-label="Fermer l’aperçu" onClick={() => {
          onDismiss();
          anchor.focus();
        }}><CalendarIcon name="close" /></button>
      </div>
      <dl>
        <dt>Arrivée</dt><dd>{formatDay.format(parseIsoDateUtc(date_entree)!)}</dd>
        <dt>Départ</dt><dd>{formatDay.format(parseIsoDateUtc(date_sortie)!)}</dd>
      </dl>
      <div className="multi-calendar-popover__meta">
        <span>{nb_nuits} nuit{nb_nuits > 1 ? "s" : ""}</span>
        {guests > 0 && <span>{guests} voyageur{guests > 1 ? "s" : ""}</span>}
        {!optionExpiresAt && <span>{source}</span>}
      </div>
      {optionExpiresAt ? (
        <div className="multi-calendar-popover__footer">
          <span>Option jusqu’au {formatDay.format(new Date(optionExpiresAt))}</span>
          {optionHref && <Link to={optionHref}>Ouvrir la demande <CalendarIcon name="next" /></Link>}
        </div>
      ) : (
        <div className="multi-calendar-popover__footer">
          <button type="button" onClick={onOpen}>Ouvrir la réservation <CalendarIcon name="next" /></button>
        </div>
      )}
    </div>
  );
}

const icons = {
  previous: "m14.5 6-6 6 6 6",
  next: "m9.5 6 6 6-6 6",
  close: "m6 6 12 12M18 6 6 18",
  calendar: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2-2v4m10-4v4M3 10h18",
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

function CalendarBoard({ days, today, data, holidays, canCreate, selection, onCreate, onSelect }: {
  days: CalendarDays;
  today: string;
  data: CalendarData;
  holidays?: DataState<SchoolHoliday[]>;
  canCreate: boolean;
  selection: Selection | null;
  onCreate: (creation: Creation) => void;
  onSelect: (selection: Selection) => void;
}) {
  const titleId = useId();
  const months = days.flatMap((day, index) => index === 0 || day.monthStart ? [{ date: day.date, index }] : []);
  const colors = buildPaymentColorMap(data.sourceColors);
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
          data.reservations.filter((reservation) => reservation.gite_id === gite.id),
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
                  onClick={() => onCreate({ giteId: gite.id, entry: day.iso, exit: formatUtcDateKey(shiftCalendarDay(day.date, 1)) })}
                ><span aria-hidden="true">+</span></button>
              ) : <span aria-hidden="true" key={day.iso} className={className} style={style} />;
            })}
            {stays.map(({ reservation, first, end, lane, continuesBefore, continuesAfter }) => {
              const name = reservationName(reservation);
              const guests = reservation.nb_adultes + (reservation.nb_enfants_2_17 ?? 0);
              return (
                <button
                  key={reservation.id}
                  type="button"
                  className={`multi-calendar-stay${reservation.optionExpiresAt ? " is-option" : ""}${continuesBefore ? " continues-before" : ""}${continuesAfter ? " continues-after" : ""}`}
                  style={{
                    ...spanStyle(first, end, lane),
                    "--stay-color": reservation.optionExpiresAt ? "var(--primary)" : getPaymentColorFromMap(getBookingSource(reservation), colors),
                  } as CSSProperties}
                  aria-haspopup="dialog"
                  aria-expanded={selection?.boardId === titleId && selection.reservation.id === reservation.id}
                  aria-label={`${name}, ${gite.nom}, ${reservation.optionExpiresAt ? "option" : "réservation"}, arrivée le ${formatDay.format(parseIsoDateUtc(reservation.date_entree)!)}, départ le ${formatDay.format(parseIsoDateUtc(reservation.date_sortie)!)}`}
                  data-day={first}
                  onClick={(event) => onSelect({ anchor: event.currentTarget, boardId: titleId, reservation, gite })}
                >
                  <span>{name}</span>
                  {guests > 0 && end - first >= 3 && <small aria-hidden="true">×{guests}</small>}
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
  const [selection, select] = useState<Selection | null>(null);
  const dismissSelection = useCallback(() => select(null), []);
  const [creation, setCreation] = useState<Creation | null>(null);
  const [detail, setDetail] = useState<Selection | null>(null);
  const sources = useBookingSourceOptions();
  const displayedHolidays = holidayState?.key === startIso + lastIso ? holidayState : undefined;
  const displayedCalendar = calendar?.key === key ? calendar : undefined;
  const data = displayedCalendar?.data;
  const canCreate = canCurrentUserWritePage("reservations") && canCurrentUserAccessPage("gites") && canCurrentUserViewAmounts();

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
      select((current) => current?.reservation.optionExpiresAt && Date.parse(current.reservation.optionExpiresAt) <= Date.now() ? null : current);
    }, Math.min(Math.max(0, nextExpiration - Date.now() + 1), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [data]);

  const boards = useMemo(() => {
    const first = parseIsoDateUtc(startIso)!;
    return [first, shiftCalendarDay(first, daysPerBoard)].map((start) => buildCalendarDays(start, daysPerBoard));
  }, [startIso, daysPerBoard]);

  function goTo(next: Date) {
    select(null);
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
          <h1>Multicalendrier</h1>
          <HelpPopover label="Multicalendrier">
            Sélectionnez une réservation pour voir son aperçu{canCreate ? ", ou une nuit libre pour réserver." : "."} Utilisez les flèches du clavier pour parcourir la grille.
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
          selection={selection}
          onCreate={setCreation}
          onSelect={select}
        />
      ))}

      {selection && (
        <ReservationPopover
          key={selection.boardId + selection.reservation.id}
          selection={selection}
          source={sources.label(getBookingSource(selection.reservation))}
          optionHref={selection.reservation.optionExpiresAt && canCurrentUserAccessPage("booking_requests")
            ? `/demandes/${encodeURIComponent(selection.reservation.id.slice("option:".length))}` : undefined}
          onDismiss={dismissSelection}
          onOpen={() => { setDetail(selection); select(null); }}
        />
      )}
      {detail && (
        <DesktopReservationDialog
          reservations={[{ label: "Séjour", reservation: { ...detail.reservation, gite: detail.gite } }]}
          initialReservationId={detail.reservation.id}
          onClose={() => {
            setDetail(null);
            window.requestAnimationFrame(() => detail.anchor.focus());
          }}
          onOpenReservation={openInReservations}
          onSaved={() => setRevision((value) => value + 1)}
        />
      )}
      {creation && (
        <Suspense fallback={<div className="multi-calendar-state" role="status">Ouverture du formulaire…</div>}>
          <CreateDialog
            {...creation}
            smsEnabled={smsEnabled}
            onClose={() => setCreation(null)}
            onChange={() => setRevision((value) => value + 1)}
          />
        </Suspense>
      )}
    </div>
  );
}
