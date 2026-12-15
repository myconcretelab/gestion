import assert from "node:assert/strict";
import test from "node:test";
import {
  getReservationDialogRoute,
  getReservationsLocationPeriod,
  reservationDialogLink,
} from "../src/utils/reservationNavigation";

test("initialise directement l'année et le mois demandés par un lien", () => {
  assert.deepEqual(
    getReservationsLocationPeriod(
      "?focus=reservation-1&tab=gite-1&year=2027&month=4",
      2026,
    ),
    { year: 2027, month: 4 },
  );
});

test("utilise l'année courante quand les paramètres sont absents ou invalides", () => {
  assert.deepEqual(
    getReservationsLocationPeriod("?year=invalide&month=15", 2026),
    {
      year: 2026,
      month: 0,
    },
  );
});

test("les règlements s’ouvrent au-dessus du rapport avec ses filtres et son ancre", () => {
  const background = {
    pathname: "/rapports/social", search: "?month=2027-04&gite=1&gite=2", hash: "#operations", key: "report", state: null,
  };
  const { to, state } = reservationDialogLink(background, { reservationId: "reservation /1", view: "payments" });
  const url = new URL(to, "https://example.test");
  assert.equal(url.pathname, background.pathname);
  assert.deepEqual(url.searchParams.getAll("gite"), ["1", "2"]);
  const location = { pathname: url.pathname, search: url.search, hash: url.hash, key: "popup", state };
  assert.deepEqual(getReservationDialogRoute(location), {
    background, reservationId: "reservation /1", view: "payments", canGoBack: true,
  });
  const direct = getReservationDialogRoute({ ...location, state: null });
  assert.equal(direct?.canGoBack, false);
  assert.equal(direct?.background.search, background.search);
  assert.equal(direct?.background.hash, background.hash);
});

test("les anciens liens de réservation ouvrent la fiche ou l’action demandée", () => {
  const background = { pathname: "/reservations", search: "?year=2027&tab=gite-1", hash: "", key: "default", state: null };
  assert.equal(getReservationDialogRoute(background), null);
  for (const [parameters, view] of [["", "stay"], ["&payments=1", "payments"], ["&invoices=1", "invoice-split"]]) {
    const location = { ...background, search: background.search + "&focus=reservation-1" + parameters, hash: "#reservation-reservation-1" };
    assert.deepEqual(getReservationDialogRoute(location), {
      reservationId: "reservation-1", view, canGoBack: false, background,
    });
  }
});
