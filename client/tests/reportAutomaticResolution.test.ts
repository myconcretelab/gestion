import assert from "node:assert/strict";
import test from "node:test";
import {
  createReport,
  type EvaluatedOperation,
  type ReportResult,
} from "@contrats/shared";
import { automaticResolutionNote } from "../src/features/finance/reports/reportAutomaticResolution.ts";

const report = createReport("social", "automatic");
const row: EvaluatedOperation = {
  id: "payment-a",
  reservation: "RES-1",
  guest: "Camille Martin",
  propertyId: "g1",
  category: "accommodation",
  amountCents: 50000,
  nights: 0,
  paymentDate: "2026-10-10",
  stayDate: "2026-10-10",
  channel: "Direct",
  paymentMethod: "cash",
  issues: [],
  status: "included",
  reason: "",
  value: 50000,
  effectiveDate: "2026-10-10",
};
const result = (rows: EvaluatedOperation[]): ReportResult => ({
  rows,
  total: rows.reduce((sum, item) => sum + item.value, 0),
  includedCount: rows.length,
  reviewCount: 0,
  excludedCount: 0,
});

test("une date ou un mode de paiement modifié reçoit une justification automatique", () => {
  const before = result([row]);
  const after = result([
    { ...row, effectiveDate: "2026-10-11", paymentMethod: "card" },
  ]);
  const note = automaticResolutionNote(report, { result: before }, after);
  assert.match(note ?? "", /total inchangé/);
  assert.match(note ?? "", /1 date, 1 mode de paiement/);
  assert.match(note ?? "", /Valeurs retenues et statuts inchangés/);
});

test("des montants qui se compensent ne sont jamais résolus automatiquement", () => {
  const second = { ...row, id: "payment-b" };
  const before = result([row, second]);
  const after = result([
    { ...row, value: 50100 },
    { ...second, value: 49900 },
  ]);
  assert.equal(
    automaticResolutionNote(report, { result: before }, after),
    null,
  );
});

test("une opération à vérifier ou un changement de registre inclus impose un examen manuel", () => {
  const before = result([row]);
  const paymentChanged = result([{ ...row, paymentMethod: "card" }]);
  assert.equal(
    automaticResolutionNote(
      report,
      { result: before },
      {
        ...paymentChanged,
        reviewCount: 1,
      },
    ),
    null,
  );
  assert.equal(
    automaticResolutionNote(
      report,
      { result: before },
      {
        ...paymentChanged,
        rows: [
          {
            ...paymentChanged.rows[0],
            declarationSourceSignature: "new-source",
          },
        ],
      },
    ),
    null,
  );
});

test("une modification du registre hors périmètre peut être justifiée automatiquement", () => {
  const excluded = { ...row, status: "excluded" as const, value: 0 };
  const before = result([excluded]);
  const after = result([
    { ...excluded, nights: 16, declarationSourceSignature: "new-source" },
  ]);
  assert.match(
    automaticResolutionNote(report, { result: before }, after) ?? "",
    /données du registre hors périmètre/,
  );
});
