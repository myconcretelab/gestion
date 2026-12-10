import assert from "node:assert/strict";
import test from "node:test";
import { getNextReservationMovement, getParisMovementClock } from "../src/utils/nextReservationMovement";
import type { Reservation } from "../src/utils/types";

const stay = (id: string, start: string, end: string, extra: Partial<Reservation> = {}) => ({
  id,
  gite_id: "g1",
  gite: { id: "g1", nom: "La Maison", prefixe_contrat: "MA", heure_arrivee_defaut: "16:30", heure_depart_defaut: "10:00" },
  date_entree: start,
  date_sortie: end,
  ...extra,
}) as Reservation;

test("le départ puis l’arrivée d’une rotation restent deux mouvements distincts", () => {
  const outgoing = stay("out", "2026-07-01", "2026-07-06");
  const incoming = stay("in", "2026-07-06", "2026-07-12", { movement_hours: { arrival: "18:15" } });
  const nextAt = (time: string) =>
    getNextReservationMovement([incoming, outgoing], "2026-07-20", getParisMovementClock(new Date(time)));

  assert.deepEqual(nextAt("2026-07-06T08:00:30Z"), {
    reservation: outgoing, type: "depart", date: "2026-07-06", time: "10:00",
  });
  assert.deepEqual(nextAt("2026-07-06T08:01:00Z"), {
    reservation: incoming, type: "arrival", date: "2026-07-06", time: "18:15",
  });
});

test("l’heure de Paris détermine le jour et un horaire invalide reprend celui du gîte", () => {
  const clock = getParisMovementClock(new Date("2026-12-10T23:10:00Z"));
  assert.deepEqual(clock, { date: "2026-12-11", time: "00:10" });
  const ignored = stay("ignored", "2026-12-11", "2026-12-12", { gite_id: null });
  const incoming = stay("in", "2026-12-12", "2026-12-15", { movement_hours: { arrival: "24:00" } });
  const first = getNextReservationMovement([ignored, incoming], "2026-12-12", clock);
  assert.equal(first?.reservation.id, incoming.id);
  assert.equal(first?.time, "16:30");
  assert.equal(getNextReservationMovement([ignored, incoming], "2026-12-11", clock), null);
});

test("à la même heure, le départ est présenté en premier", () => {
  const outgoing = stay("out", "2026-12-09", "2026-12-10", { movement_hours: { departure: "9:30" } });
  const incoming = stay("in", "2026-12-10", "2026-12-11", { movement_hours: { arrival: "09:30" } });
  const next = getNextReservationMovement([incoming, outgoing], "2026-12-11", { date: "2026-12-10", time: "09:00" });
  assert.equal(next?.reservation.id, outgoing.id);
  assert.equal(next?.time, "09:30");
});
