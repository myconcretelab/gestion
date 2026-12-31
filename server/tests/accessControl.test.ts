import assert from "node:assert/strict";
import test from "node:test";
import {
  isAmountsOnlyApiPath,
  isWriteMethod,
  containsMonetaryFields,
  redactMonetaryValues,
  getRequiredPageForApiPath,
  getRequiredBusinessPermission,
  getAdditionalBusinessPermissions,
  hasBusinessPermission,
  canActAsRequestedUser,
} from "../src/services/accessControl.ts";
import type { AppUserSummary } from "../src/services/appUsers.ts";

test("l’ajout d’un taux depuis un séjour requiert les droits sur les réservations, les paramètres et les montants", () => {
  const path = "/reservations/r1/payments/pricing/commission-rate";
  assert.equal(getRequiredBusinessPermission("POST", path), "reservations:write");
  assert.deepEqual(getAdditionalBusinessPermissions("POST", path, {}), ["settings:write"]);
  assert.equal(isAmountsOnlyApiPath(path), true);
});

test("l’atelier sandbox exige les droits d’intégration pour toute route et tout verbe",()=>{
  for(const method of ["GET","POST","PUT","DELETE"])
    for(const path of ["/superpdp-workshop","/superpdp-workshop/activate","/superpdp-workshop/id/pdf/native","/superpdp-workshop/id/send","/superpdp-workshop/id/recordPayment","/superpdp-workshop/id/sendPayment"])
      assert.equal(getRequiredBusinessPermission(method,path),"integrations:manage");
});

test("redactMonetaryValues retire les montants sans masquer les compteurs", () => {
  const checkIn = new Date("2026-11-28T00:00:00Z");
  const result = redactMonetaryValues({
    id: "reservation-1",
    total_count: 4,
    date_entree: checkIn,
    prix_total: 420,
    pricing_snapshot: {
      montant_hebergement: 380,
      options_detail: { draps: 20, menage: 20 },
    },
    guest: { name: "Camille", adults_count: 2 },
    prices_by_gite: { gite_1: 120 },
  }) as Record<string, unknown>;

  assert.equal(result.total_count, 4);
  assert.equal(result.date_entree, checkIn);
  assert.equal(result.prix_total, null);
  assert.deepEqual(result.pricing_snapshot, {
    montant_hebergement: null,
    options_detail: {},
  });
  assert.deepEqual(result.guest, { name: "Camille", adults_count: 2 });
  assert.deepEqual(result.prices_by_gite, {});
});

test("les parts de taxe et leur contexte sont masqués sans droit aux montants", () => {
  assert.equal(containsMonetaryFields({ tourist_tax: { expectedCents: 600 } }), true);
  assert.deepEqual(redactMonetaryValues({
    id: "payment-1",
    tourist_tax: { amountCents: 600, sourceRevision: "a".repeat(64) },
    tourist_tax_details: '{"amountCents":600}',
  }), { id: "payment-1", tourist_tax: {}, tourist_tax_details: null });
});

const worker = {
  id: "user-1", loginId: "worker", displayName: "Worker", firstName: "Work", lastName: "Er",
  gestionnaireId: null, intervenantId: "worker-1", roles: ["worker"], status: "worker",
  telephone: null, email: null, adresse: null, telegramChatId: null, hourlyRate: 0,
  cleaningCheckRate: 0, fullCleaningRate: 0, fullCleaningRates: {}, pageAccess: ["today", "reservations", "calendar", "planning_relay"],
  isActive: true, permissions: { canWrite: true, canViewAmounts: false, isOwner: false },
} as AppUserSummary;

test("l’historique des heures exige les droits du suivi des interventions", () => {
  const path = "/intervenants/hours/history";
  assert.equal(getRequiredBusinessPermission("GET", path), "planning:read");
  assert.deepEqual(getAdditionalBusinessPermissions("GET", path, {}), ["settings:read"]);
  assert.equal(hasBusinessPermission(worker, "settings:read"), false);
  const manager = { ...worker, status: "custom" as const, pageAccess: ["planning_relay", "settings"] as AppUserSummary["pageAccess"] };
  assert.equal(hasBusinessPermission(manager, "settings:read"), true);
  assert.equal(canActAsRequestedUser(manager, path, {}), true);
});

test("corriger ou supprimer des heures depuis un séjour requiert les deux droits d’écriture", () => {
  const path = "/reservations/r1/interventions/h1";
  for (const method of ["PATCH", "DELETE"]) {
    assert.equal(getRequiredBusinessPermission(method, path), "reservations:write");
    assert.deepEqual(getAdditionalBusinessPermissions(method, path, {}), ["planning:write"]);
  }
});

test("les tâches du drawer restent utilisables depuis Aujourd’hui ou Calendrier sans ouvrir les réglages du planning", () => {
  assert.equal(getRequiredBusinessPermission("PUT", "/action-tasks/shortcuts"), "planning:write");
  assert.equal(getRequiredPageForApiPath("/action-tasks/shortcuts"), "planning_relay");
  assert.equal(hasBusinessPermission({ ...worker, pageAccess: ["today"] }, "planning:write"), false);
  for (const page of ["today", "calendar"] as const) {
    const drawerUser = { ...worker, pageAccess: [page] };
    for (const action of ["assignment", "status", "note"]) {
      const path = `/action-tasks/tasks/task-a/${action}`;
      const permission = getRequiredBusinessPermission("PATCH", path)!;
      assert.equal(permission, "actions:execute");
      assert.equal(hasBusinessPermission(drawerUser, permission), true);
      assert.equal(getRequiredPageForApiPath(path), null);
    }
    assert.equal(getRequiredBusinessPermission("PATCH", "/action-tasks/tasks/task-a"), "actions:execute");
    assert.equal(getRequiredPageForApiPath("/action-tasks/tasks/task-a"), null);
    assert.equal(hasBusinessPermission(drawerUser, "planning:write"), false);
    assert.equal(getRequiredPageForApiPath("/action-tasks/templates/template-a"), "planning_relay");
  }
  assert.equal(hasBusinessPermission({ ...worker, pageAccess: ["reservations"] }, "actions:execute"), false);
});

test("rattacher des gîtes depuis les établissements exige aussi gites:write", () => {
  const settingsOnly = { ...worker, pageAccess: ["settings"] } as AppUserSummary;
  const path = "/fiscal-entities/company/establishments/establishment";
  assert.equal(hasBusinessPermission(settingsOnly, getRequiredBusinessPermission("PUT", path)!), true);
  assert.deepEqual(getAdditionalBusinessPermissions("PUT", path, { gite_links: [{ gite_id: "gite" }] }), ["gites:write"]);
  assert.equal(hasBusinessPermission(settingsOnly, "gites:write"), false);
  assert.equal(hasBusinessPermission({ ...settingsOnly, pageAccess: ["settings", "gites"] }, "gites:write"), true);
  assert.deepEqual(getAdditionalBusinessPermissions("POST", "/fiscal-entities/company/establishments", { gite_links: [{}] }), ["gites:write"]);
  assert.deepEqual(getAdditionalBusinessPermissions("PUT", path, { gite_links: [] }), []);
  assert.deepEqual(getAdditionalBusinessPermissions("PUT", path, {}), []);
  assert.deepEqual(getAdditionalBusinessPermissions("GET", path, { gite_links: [{}] }), []);
});

test("chaque famille de routes reçoit une permission métier explicite", () => {
  const cases: Array<[string, string, string]> = [
    ["GET", "/reservations", "reservations:read"], ["POST", "/reservations", "reservations:write"],
    ["GET", "/gites", "gites:read"], ["PUT", "/gites/1", "gites:write"],
    ["GET", "/gites/1/season-rates", "rates:read"], ["GET", "/reservations/calendar", "calendar:read"],
    ["GET", "/contracts", "contracts:read"], ["POST", "/contracts", "contracts:write"],
    ["GET", "/invoices", "invoices:read"], ["GET", "/statistics", "statistics:read"],
    ["GET", "/personal-expenses", "finances:read"], ["POST", "/urssaf-declarations", "declarations:write"],
    ["GET", "/users", "users:read"], ["PUT", "/settings/security", "settings:write"],
    ["GET", "/fiscal-entities", "settings:read"], ["GET", "/fiscal-entities/inventory", "settings:read"],
    ["GET", "/fiscal-entities/1/superpdp", "integrations:manage"],
    ["GET", "/invoices/1/electronic", "integrations:manage"],
    ["GET", "/purchase-invoices", "integrations:manage"],
    ["GET", "/purchase-invoices/1/original", "integrations:manage"],
    ["PUT", "/purchase-invoices/1/match", "integrations:manage"],
    ["DELETE", "/purchase-invoices/1/match", "integrations:manage"],
    ["PUT", "/fiscal-entities/1/superpdp/inbox", "integrations:manage"],
    ["POST", "/invoices/1/electronic/prepare", "integrations:manage"],
    ["POST", "/invoices/1/electronic/send", "integrations:manage"],
    ["GET", "/invoices/1/electronic/factur-x", "integrations:manage"],
    ["PUT", "/fiscal-entities/1/superpdp/config", "integrations:manage"],
    ["POST", "/fiscal-entities/1/superpdp/connect", "integrations:manage"],
    ["GET", "/fiscal-entities/superpdp/oauth/callback", "integrations:manage"],
    ["POST", "/fiscal-entities/1/establishments", "settings:write"],
    ["GET", "/gites/fiscal-establishments", "gites:read"],
    ["GET", "/settings/pump/status", "integrations:manage"], ["GET", "/planning-relay-periods", "planning:read"],
    ["GET", "/cleaning-tasks", "planning:read"], ["PATCH", "/cleaning-tasks/task-1/status", "cleaning:execute"],
    ["PATCH", "/cleaning-tasks/task-1/note", "cleaning:execute"],
    ["PUT", "/cleaning-tasks/rules/gite-1", "planning:write"],
    ["GET", "/action-tasks", "planning:read"], ["POST", "/action-tasks/templates", "planning:write"],
    ["PATCH", "/action-tasks/tasks/task-1/status", "actions:execute"],
    ["PATCH", "/action-tasks/tasks/task-1/note", "actions:execute"],
    ["PUT", "/today/cleaning-readiness/gite-1", "cleaning:execute"],
    ["GET", "/booking-requests", "booking_requests:read"], ["GET", "/today/overview/primary", "today:read"],
  ];
  for (const [method, path, permission] of cases) assert.equal(getRequiredBusinessPermission(method, path), permission, `${method} ${path}`);
});

test("un intervenant est refusé sur les familles hors rôle et ne peut pas emprunter une identité", () => {
  assert.equal(hasBusinessPermission(worker, "reservations:read"), true);
  assert.equal(hasBusinessPermission(worker, "contracts:read"), false);
  assert.equal(hasBusinessPermission(worker, "users:read"), false);
  assert.equal(hasBusinessPermission(worker, "integrations:manage"), false);
  assert.equal(hasBusinessPermission(worker, "settings:read"), false);
  assert.equal(hasBusinessPermission(worker, "settings:write"), false);
  assert.equal(canActAsRequestedUser(worker, "/interventions", { userId: "user-2" }), false);
  assert.equal(canActAsRequestedUser(worker, "/intervenants/hours/worker-2", {}), false);
  assert.equal(canActAsRequestedUser(worker, "/intervenants/hours/worker-1", {}), true);
  assert.equal(canActAsRequestedUser(worker, "/reservations/r1/interventions/h1", { workerId: "worker-2" }), false);
  assert.equal(canActAsRequestedUser(worker, "/reservations/r1/interventions/h1", { worked_on: "2026-12-10" }), true);
  const readOnlyWorker = { ...worker, permissions: { ...worker.permissions, canWrite: false } };
  assert.equal(hasBusinessPermission(readOnlyWorker, "cleaning:execute"), true);
  assert.equal(hasBusinessPermission(readOnlyWorker, "actions:execute"), true);
  assert.equal(hasBusinessPermission(readOnlyWorker, "planning:write"), false);
  const todayOnlyWorker = { ...readOnlyWorker, pageAccess: ["today"] as AppUserSummary["pageAccess"] };
  assert.equal(hasBusinessPermission(todayOnlyWorker, "cleaning:execute"), true);
  assert.equal(hasBusinessPermission(todayOnlyWorker, "planning:read"), false);
  assert.equal(hasBusinessPermission({ ...todayOnlyWorker, pageAccess: [] }, "cleaning:execute"), false);
});

test("les API dédiées respectent le droit de page", () => {
  assert.equal(getRequiredPageForApiPath("/today/overview/primary"), "today");
  assert.equal(getRequiredPageForApiPath("/contracts/abc"), "contracts");
  assert.equal(getRequiredPageForApiPath("/users/owners"), "gites");
  assert.equal(getRequiredPageForApiPath("/users"), "settings");
  assert.equal(getRequiredPageForApiPath("/fiscal-entities/inventory"), "settings");
  assert.equal(getRequiredPageForApiPath("/cleaning-tasks"), "planning_relay");
  assert.equal(getRequiredPageForApiPath("/action-tasks"), "planning_relay");
  assert.equal(getRequiredPageForApiPath("/reservations/calendar"), null);
});

test("les modules financiers et les méthodes d'écriture sont identifiés", () => {
  assert.equal(isAmountsOnlyApiPath("/contracts/abc/pdf"), true);
  assert.equal(isAmountsOnlyApiPath("/statistics"), true);
  assert.equal(isAmountsOnlyApiPath("/reservations"), false);
  assert.equal(isAmountsOnlyApiPath("/reservations/stay/payment-links"), true);
  assert.equal(isAmountsOnlyApiPath("/reservations/stay/payment-links/link/revoke"), true);
  assert.equal(isWriteMethod("PATCH"), true);
  assert.equal(isWriteMethod("GET"), false);
  assert.equal(containsMonetaryFields({ commentaire: "ok", prix_total: 50 }), true);
  assert.equal(containsMonetaryFields({ commentaire: "ok", adults_count: 2 }), false);
});

test("le registre des règlements est réservé aux droits sur les montants, y compris les annulations", () => {
  for (const path of ["/reservations/r/payments", "/reservations/r/payments/p/void"]) {
    assert.equal(isAmountsOnlyApiPath(path), true);
    assert.equal(getRequiredBusinessPermission("POST", path), "reservations:write");
  }
  const invoicePayment = "/invoices/i/payment";
  assert.equal(getRequiredBusinessPermission("PATCH", invoicePayment), "invoices:write");
  assert.deepEqual(getAdditionalBusinessPermissions("PATCH", invoicePayment, { payment: {} }), ["reservations:write"]);
  assert.deepEqual(getAdditionalBusinessPermissions("PATCH", invoicePayment, { expected_payment_id: "payment" }), ["reservations:write"]);
  assert.deepEqual(getAdditionalBusinessPermissions("PATCH", invoicePayment, { statut_paiement: "reglee" }), []);
  const redacted = redactMonetaryValues({ booking_source: "Direct", payment_tracking: { received: 200, remaining: 800, entries: [{ amount: 200 }] } });
  assert.deepEqual(redacted, { booking_source: "Direct", payment_tracking: {} });
});

test("les rapports exigent les droits de déclaration et d’accès aux montants ; la ventilation relève des réservations", () => {
  assert.equal(getRequiredBusinessPermission("GET", "/reports"), "declarations:read");
  assert.equal(getRequiredBusinessPermission("GET", "/reports/reminders"), "declarations:read");
  assert.equal(getRequiredPageForApiPath("/reports/reminders"), "statistics");
  assert.equal(isAmountsOnlyApiPath("/reports/reminders"), true);
  assert.equal(getRequiredBusinessPermission("GET", "/reports/night-test/night-register"), "declarations:read");
  assert.equal(getRequiredPageForApiPath("/reports/night-test/night-register"), "statistics");
  assert.equal(isAmountsOnlyApiPath("/reports/night-test/night-register"), true);
  assert.equal(getRequiredBusinessPermission("POST", "/reports/commands"), "declarations:write");
  assert.equal(getRequiredPageForApiPath("/reports"), "statistics");
  assert.equal(getRequiredBusinessPermission("PUT", "/reservations/r/reporting-allocation"), "reservations:write");
  for (const path of ["/reports", "/REPORTS/COMMANDS", "/reports/commands", "/reservations/r/reporting-allocation", "/RESERVATIONS/R/REPORTING-ALLOCATION"]) assert.equal(isAmountsOnlyApiPath(path), true);
  assert.equal(hasBusinessPermission(worker, "declarations:read"), false);
  assert.equal(hasBusinessPermission({ ...worker, pageAccess: ["statistics"], permissions: { ...worker.permissions, canWrite: false } }, "declarations:write"), false);
});

test("l’import OTA nécessite la modification des réservations en plus des déclarations", () => {
  for (const path of ["/reports/ota/preview", "/reports/ota/apply"]) {
    assert.equal(getRequiredBusinessPermission("POST", path), "declarations:write");
    assert.deepEqual(getAdditionalBusinessPermissions("POST", path, {}), ["reservations:write"]);
  }
  assert.deepEqual(getAdditionalBusinessPermissions("GET", "/reports/ota/imports", {}), []);
  assert.deepEqual(getAdditionalBusinessPermissions("POST", "/reports/commands", {}), []);
});


test("les reversements et justificatifs requièrent les droits Statistiques et montants", () => {
  for (const path of ["/reports/commands", "/reports/receipts", "/reports/remittances/r/payments/p/receipts/file"]) {
    assert.equal(isAmountsOnlyApiPath(path), true);
    assert.equal(getRequiredPageForApiPath(path), "statistics");
    assert.equal(getRequiredBusinessPermission("GET", path), "declarations:read");
    assert.equal(getRequiredBusinessPermission("POST", path), "declarations:write");
  }
});
