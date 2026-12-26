import assert from "node:assert/strict";
import test from "node:test";
import type { CalendarReservation } from "../src/utils/calendarReservations";
import { calendarSpan, layoutCalendarStays, startOfCalendarWeek } from "../src/utils/multiCalendar";

const start = new Date("2026-12-28T00:00:00Z");
const stay = (id: string, entry: string, exit: string): CalendarReservation => ({
  id,
  gite_id: "gite",
  hote_nom: id,
  date_entree: entry,
  date_sortie: exit,
  nb_nuits: 2,
  nb_adultes: 2,
  prix_total: 200,
  frais_optionnels_montant: 0,
  frais_optionnels_declares: false,
  source_paiement: null,
});

test("une semaine commence le lundi et un séjour est découpé aux limites de la période", () => {
  assert.deepEqual(startOfCalendarWeek(new Date("2027-01-03T00:00:00Z")), start);
  assert.deepEqual(calendarSpan(start, 7, "2026-12-26", "2027-01-05"), {
    first: 0,
    end: 7,
    continuesBefore: true,
    continuesAfter: true,
  });
  assert.equal(calendarSpan(start, 7, "2026-12-26", "2026-12-28"), null);
});

test("les séjours successifs partagent une ligne et une option qui chevauche occupe une seconde ligne", () => {
  const { stays, occupied, lanes } = layoutCalendarStays([
    stay("Premier", "2026-12-28", "2026-12-30"),
    stay("Second", "2026-12-30", "2027-01-01"),
    { ...stay("Option", "2026-12-31", "2027-01-02"), optionExpiresAt: "2026-12-30T00:00:00Z" },
  ], start, 7);
  assert.deepEqual(stays.map(({ lane }) => lane), [0, 0, 1]);
  assert.deepEqual(stays.map(({ first, end }) => [first, end]), [[0.5, 2.5], [2.5, 4.5], [3.5, 5.5]]);
  assert.equal(lanes, 2);
  assert.deepEqual([...occupied], [0, 1, 2, 3, 4]);
  assert.equal(occupied.has(5), false, "une nouvelle réservation peut commencer le jour du dernier départ");
});

test("les demi-journées sont découpées aux bords de la grille sans bloquer une nuit de départ", () => {
  const { stays, occupied } = layoutCalendarStays([
    stay("Départ", "2026-12-27", "2026-12-28"),
    stay("Suite", "2027-01-03", "2027-01-04"),
  ], start, 7);
  assert.deepEqual(stays.map(({ first, end, continuesBefore, continuesAfter }) => ({ first, end, continuesBefore, continuesAfter })), [
    { first: 0, end: 0.5, continuesBefore: true, continuesAfter: false },
    { first: 6.5, end: 7, continuesBefore: false, continuesAfter: true },
  ]);
  assert.deepEqual([...occupied], [6]);
});

test("la reprise des cours est affichée selon le calendrier scolaire existant", () => {
  assert.deepEqual(calendarSpan(start, 7, "2027-01-03", "2027-01-03", { inclusiveEnd: true }), {
    first: 6,
    end: 7,
    continuesBefore: false,
    continuesAfter: false,
  });
});
