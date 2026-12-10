import type { Reservation } from "./types";

export type ReservationMovement = {
  reservation: Reservation;
  type: "arrival" | "depart";
  date: string;
  time: string;
};

const parisClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const normalizeTime = (time?: string | null) => {
  const match = time?.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : null;
};

export const getParisMovementClock = (now: Date) => {
  const parts = Object.fromEntries(parisClock.formatToParts(now).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};

export const getNextReservationMovement = (
  reservations: Reservation[],
  lastVisibleDate: string,
  now: ReturnType<typeof getParisMovementClock>,
): ReservationMovement | null => {
  const nowKey = `${now.date}T${now.time}`;
  let next: ReservationMovement | null = null;
  let nextKey = "";
  for (const reservation of reservations) {
    if (!reservation.gite_id || !reservation.gite) continue;
    const gite = reservation.gite;
    const movements = [
      {
        type: "arrival",
        date: reservation.date_entree.slice(0, 10),
        time: normalizeTime(reservation.movement_hours?.arrival) ?? normalizeTime(gite.heure_arrivee_defaut) ?? "17:00",
      },
      {
        type: "depart",
        date: reservation.date_sortie.slice(0, 10),
        time: normalizeTime(reservation.movement_hours?.departure) ?? normalizeTime(gite.heure_depart_defaut) ?? "12:00",
      },
    ] as const;
    for (const movement of movements) {
      const key = `${movement.date}T${movement.time}`;
      if (movement.date > lastVisibleDate || key < nowKey) continue;
      const sameTimeDeparture = key === nextKey && next?.type === "arrival" && movement.type === "depart";
      if (!next || key < nextKey || sameTimeDeparture) {
        next = { ...movement, reservation };
        nextKey = key;
      }
    }
  }
  return next;
};
