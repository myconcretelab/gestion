import type { CalendarReservation } from "./calendarReservations";
import { formatUtcDateKey, parseIsoDateUtc } from "./schoolHolidays";

const DAY_MS = 86_400_000;

export function shiftCalendarDay(date: Date, count: number) {
  return new Date(date.getTime() + count * DAY_MS);
}

export function calendarDayOffset(date: Date, start: Date) {
  return (date.getTime() - start.getTime()) / DAY_MS;
}

export function startOfCalendarWeek(date: Date) {
  return shiftCalendarDay(date, -((date.getUTCDay() + 6) % 7));
}

export function calendarSpan(
  start: Date,
  length: number,
  entryIso: string,
  exitIso: string,
  inclusiveEnd = false,
) {
  const entry = parseIsoDateUtc(entryIso);
  const exit = parseIsoDateUtc(exitIso);
  if (!entry || !exit) return null;
  const firstDay = calendarDayOffset(entry, start);
  const afterLastDay = calendarDayOffset(exit, start) + Number(inclusiveEnd);
  const first = Math.max(0, firstDay);
  const end = Math.min(length, afterLastDay);
  return first < end ? {
    first,
    end,
    continuesBefore: firstDay < 0,
    continuesAfter: afterLastDay > length,
  } : null;
}

export function layoutCalendarStays(reservations: CalendarReservation[], start: Date, length: number) {
  const occupied = new Set<number>();
  const laneEnds: number[] = [];
  const spans = reservations
    .flatMap((reservation) => {
      const span = calendarSpan(start, length, reservation.date_entree, reservation.date_sortie);
      return span ? [{ ...span, reservation }] : [];
    })
    .sort((left, right) => left.first - right.first || right.end - left.end);
  const stays = spans.map((span) => {
    const availableLane = laneEnds.findIndex((end) => end <= span.first);
    const lane = availableLane < 0 ? laneEnds.length : availableLane;
    laneEnds[lane] = span.end;
    for (let day = span.first; day < span.end; day += 1) occupied.add(day);
    return { ...span, lane };
  });
  return { stays, occupied, lanes: Math.max(laneEnds.length, 1) };
}

export function buildCalendarDays(start: Date, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const date = shiftCalendarDay(start, index);
    const weekday = date.getUTCDay();
    return {
      date,
      iso: formatUtcDateKey(date),
      weekend: weekday === 0 || weekday === 6,
      weekStart: weekday === 1,
      monthStart: date.getUTCDate() === 1,
    };
  });
}
