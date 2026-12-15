import assert from "node:assert/strict";
import test from "node:test";
import { formatBookingRequestCreatedAt, getBookingRequestOptionLines } from "../src/pages/bookingRequestUi";

const now = new Date(2026, 7, 19, 18, 30);

test("affiche le chien et sa quantité avec le montant enregistré, y compris offert", () => {
  const request = { options: { chiens: { enabled: true, nb: 1 } }, pricing_snapshot: { options_detail: { chiens: 15 } } } as any;
  assert.deepEqual(getBookingRequestOptionLines(request), [{ enabled: true, label: "Chiens (1)", amount: 15 }]);
  request.pricing_snapshot.options_detail.chiens = 0;
  assert.equal(getBookingRequestOptionLines(request)[0].amount, 0);
  request.options.chiens.enabled = false;
  assert.deepEqual(getBookingRequestOptionLines(request), []);
});

test("formats recent booking requests with relative French day labels", () => {
  assert.match(
    formatBookingRequestCreatedAt(new Date(2026, 7, 19, 9, 5).toISOString(), now),
    /^Aujourd’hui, 09:05$/,
  );
  assert.match(
    formatBookingRequestCreatedAt(new Date(2026, 7, 18, 12, 15).toISOString(), now),
    /^Hier, 12:15$/,
  );
  assert.match(
    formatBookingRequestCreatedAt(new Date(2026, 7, 17, 8, 0).toISOString(), now),
    /^Avant-hier, 08:00$/,
  );
});

test("falls back to an absolute date for older booking requests", () => {
  assert.equal(
    formatBookingRequestCreatedAt(new Date(2026, 7, 10, 9, 5).toISOString(), now),
    "10/08/2026",
  );
});

test("handles a missing creation date", () => {
  assert.equal(formatBookingRequestCreatedAt(undefined, now), "Date inconnue");
});
