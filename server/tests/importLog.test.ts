import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "import-log-test-"));
process.env.DATA_DIR = directory;
const { buildPumpSessionImportLogEntry, readPumpImportReservationCount, readTraceabilityLog } =
  await import("../src/services/importLog.ts");
const { runWithOrganization } = await import("../src/services/organizationContext.ts");
after(() => fs.rmSync(directory, { recursive: true, force: true }));

test("buildPumpSessionImportLogEntry convertit une session Pump terminee en entree de traceabilite", () => {
  const entry = buildPumpSessionImportLogEntry(
    {
      sessionId: "session_123",
      status: "completed",
      createdAt: "2026-03-23T20:45:28.911Z",
      updatedAt: "2026-03-23T20:45:50.538Z",
      lastError: null,
    },
    14
  );

  assert.ok(entry);
  assert.equal(entry.source, "pump-refresh");
  assert.equal(entry.status, "success");
  assert.equal(entry.selectionCount, 14);
  assert.equal(entry.errorMessage, null);
});

test("buildPumpSessionImportLogEntry marque les refresh Pump en erreur avec leur message", () => {
  const entry = buildPumpSessionImportLogEntry({
    sessionId: "session_456",
    status: "failed",
    createdAt: "2026-03-23T20:36:06.914Z",
    updatedAt: "2026-03-23T20:36:15.463Z",
    lastError: "Bouton introuvable.",
  });

  assert.ok(entry);
  assert.equal(entry.source, "pump-refresh");
  assert.equal(entry.status, "error");
  assert.equal(entry.errorMessage, "Bouton introuvable.");
  assert.equal(entry.selectionCount, 0);
});

test("buildPumpSessionImportLogEntry ignore les sessions Pump non finalisees", () => {
  const entry = buildPumpSessionImportLogEntry({
    sessionId: "session_789",
    status: "running",
    createdAt: "2026-03-23T20:36:06.914Z",
    updatedAt: "2026-03-23T20:36:15.463Z",
  });

  assert.equal(entry, null);
});

test("le journal liste les captures Pump sans les lire et charge le compte historique sur demande", () => {
  const sessionsDir = path.join(directory, "pump", "sessions");
  const storageDir = path.join(sessionsDir, "ancienne");
  fs.mkdirSync(path.join(storageDir, "responses"), { recursive: true });
  fs.writeFileSync(path.join(storageDir, "metadata.json"), JSON.stringify({
    responses: [{ filename: "calendar.json", url: "multicalListingsAndCalendars" }],
  }));
  fs.writeFileSync(path.join(storageDir, "responses", "calendar.json"), JSON.stringify({
    body: { data: { patek: { getMultiCalendarListingsAndCalendars: {
      hostCalendarsResponse: { calendars: [{ listingId: "g1", days: [{
        day: "2026-03-19", listingId: "g1", available: false, bookable: false, notes: "Blocage",
        unavailabilityReasons: { reservation: null, hostBusy: true, busySubtype: "HOST_BUSY" },
      }] }] },
    } } } },
  }));
  const old = { sessionId: "ancienne", status: "completed", updatedAt: "2026-03-19T15:00:00Z", storageDir };
  const current = { sessionId: "nouvelle", status: "completed", updatedAt: "2026-03-20T15:00:00Z", reservationCount: 7 };
  fs.writeFileSync(path.join(sessionsDir, "index.json"), JSON.stringify({ sessions: { ancienne: old, nouvelle: current } }));

  assert.deepEqual(readTraceabilityLog().map(({ selectionCount }) => selectionCount), [7, null]);
  assert.equal(readPumpImportReservationCount("ancienne"), 1);
  assert.equal(readPumpImportReservationCount("nouvelle"), 7);
  assert.deepEqual(readTraceabilityLog().map(({ selectionCount }) => selectionCount), [7, 1]);
  assert.equal(readPumpImportReservationCount("inconnue"), undefined);
  runWithOrganization({ organizationId: "org_autre", source: "test" }, () => {
    assert.deepEqual(readTraceabilityLog(), []);
    assert.equal(readPumpImportReservationCount("ancienne"), undefined);
  });
});
