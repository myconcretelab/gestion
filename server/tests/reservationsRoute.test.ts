import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

type MockResponse = {
  statusCode: number;
  body: unknown;
  locals?: Record<string, unknown>;
  status: (code: number) => MockResponse;
  json: (payload: unknown) => MockResponse;
  end: () => MockResponse;
};

const createMockResponse = (): MockResponse => {
  const response: MockResponse = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
  return response;
};

const getRouteHandler = (router: any, method: "get" | "post" | "patch", routePath: string) => {
  const layer = router.stack.find(
    (item: any) => item.route?.path === routePath && item.route?.methods?.[method],
  );
  assert.ok(layer, `Route introuvable: ${method.toUpperCase()} ${routePath}`);
  return layer.route.stack[0].handle as (req: any, res: any, next: (err?: unknown) => void) => Promise<void>;
};

test("GET /reservations/:id expose le moyen des arrhes et conserve le total d'un contrat réglé", async () => {
  const previousUrl = process.env.DATABASE_URL;
  const prisma = (await import("../src/db/prisma.ts")).default as any;
  const original = {
    reservationFindUnique: prisma.reservation.findUnique,
    reservationFindMany: prisma.reservation.findMany,
    contractFindMany: prisma.contrat.findMany,
    invoiceFindMany: prisma.facture.findMany,
    bookingPaymentFindMany: prisma.bookingPayment.findMany,
    queryRaw: prisma.$queryRaw,
  };
  const contract = {
    id: "c", reservation_id: "r", numero_contrat: "TEST", arrhes_montant: 280, solde_montant: 1120,
    signed_document_path: "test/signed.pdf", locataire_email: "locataire@example.test",
    statut_reception_contrat: "recu", date_reception_contrat: new Date("2026-10-12T12:00:00Z"),
    statut_paiement_arrhes: "recu", statut_paiement_solde: "regle",
    mode_paiement_arrhes: "Chèque", date_paiement_arrhes: new Date("2026-10-13T12:00:00Z"),
  };
  const siblingContract = {
    id: "c2", reservation_id: "sibling", numero_contrat: "SIBLING", arrhes_montant: 80, solde_montant: 320,
    signed_document_path: null, locataire_email: null,
    statut_reception_contrat: "non_recu", date_reception_contrat: null,
    statut_paiement_arrhes: "non_recu", statut_paiement_solde: "non_regle",
    mode_paiement_arrhes: null, date_paiement_arrhes: null,
  };
  let includeGroup = false;
  try {
    prisma.reservation.findUnique = async () => ({
      id: "r", date_entree: new Date("2026-10-26"), date_sortie: new Date("2026-10-30"),
      nb_nuits: 4, prix_total: 1400, options: "{}", energy_tracking: "[]",
      stay_group_id: includeGroup ? "stay" : null,
    });
    prisma.reservation.findMany = async ({ select }: any) => includeGroup && select?.stay_group_id
      ? [{ id: "r", stay_group_id: "stay" }, { id: "sibling", stay_group_id: "stay" }]
      : [];
    prisma.contrat.findMany = async ({ select }: any) => {
      assert.equal(select.statut_reception_contrat, true);
      assert.equal(select.date_reception_contrat, true);
      assert.equal(select.signed_document_path, true);
      assert.equal(select.locataire_email, true);
      assert.equal(select.mode_paiement_arrhes, true);
      assert.equal(select.date_paiement_arrhes, true);
      return includeGroup ? [contract, siblingContract] : [contract];
    };
    prisma.facture.findMany = async ({ where }: any) => {
      assert.equal(where.document_kind, "invoice");
      assert.deepEqual(where.OR[0].reservation_id.in, includeGroup ? ["r", "sibling"] : ["r"]);
      return [{
        id: "f", numero_facture: "FACT-TEST",
        reservation_id: process.env.DATABASE_URL?.startsWith("file:") ? null : "r",
        reservation_items: process.env.DATABASE_URL?.startsWith("file:") ? '[{"reservation_id":"r"}]' : "[]",
      }, ...(includeGroup ? [
        { id: "split", numero_facture: "FACT-SPLIT", reservation_id: "sibling", reservation_items: '[{"reservation_id":"r"},{"reservation_id":"sibling"}]' },
        { id: "unrelated", numero_facture: "FACT-OTHER", reservation_id: null, reservation_items: '[{"reservation_id":"other"}]' },
      ] : [])];
    };
    prisma.bookingPayment.findMany = async () => [];
    prisma.$queryRaw = async (query: any) => {
      assert.match(query.strings.join(""), /"statut_reception_contrat"/);
      assert.match(query.strings.join(""), /"date_reception_contrat"/);
      assert.match(query.strings.join(""), /"signed_document_path"/);
      assert.match(query.strings.join(""), /"locataire_email"/);
      assert.match(query.strings.join(""), /"mode_paiement_arrhes"/);
      assert.match(query.strings.join(""), /"date_paiement_arrhes"/);
      return includeGroup ? [contract, siblingContract] : [contract];
    };
    const router = (await import("../src/routes/reservations.ts")).default;
    for (const url of ["postgresql://fixture", "file:fixture.db"]) {
      process.env.DATABASE_URL = url;
      includeGroup = false;
      const response = createMockResponse();
      let nextError: unknown = null;
      await getRouteHandler(router, "get", "/:id")({ params: { id: "r" } }, response, (error) => { nextError = error; });
      assert.equal(nextError, null);
      const linked = (response.body as any).linked_contract;
      assert.equal(linked.total_montant, 1400);
      assert.equal(linked.solde_montant, 0);
      assert.equal(linked.mode_paiement_arrhes, "Chèque");
      assert.equal(linked.date_paiement_arrhes.toISOString(), "2026-10-13T12:00:00.000Z");
      assert.equal(linked.statut_reception_contrat, undefined);
      assert.deepEqual((response.body as any).linked_invoice, { id: "f", numero_facture: "FACT-TEST" });

      includeGroup = true;
      await getRouteHandler(router, "get", "/:id")({ params: { id: "r" }, query: { documents: "1" }, headers: {} }, response, (error) => { nextError = error; });
      assert.equal(nextError, null);
      assert.deepEqual((response.body as any).linked_documents, {
        contracts: [
          {
            id: "c", numero_contrat: "TEST", arrhes_montant: 280, solde_montant: 0,
            statut_reception_contrat: "recu", date_reception_contrat: contract.date_reception_contrat,
            has_signed_document: true, has_recipient_email: true,
            statut_paiement_arrhes: "recu", statut_paiement_solde: "regle",
            mode_paiement_arrhes: "Chèque", date_paiement_arrhes: contract.date_paiement_arrhes,
          },
          {
            id: "c2", numero_contrat: "SIBLING", arrhes_montant: 80, solde_montant: 320,
            statut_reception_contrat: "non_recu", date_reception_contrat: null,
            has_signed_document: false, has_recipient_email: false,
            statut_paiement_arrhes: "non_recu", statut_paiement_solde: "non_regle",
            mode_paiement_arrhes: null, date_paiement_arrhes: null,
          },
        ],
        invoices: [{ id: "f", numero_facture: "FACT-TEST" }, { id: "split", numero_facture: "FACT-SPLIT" }],
      });

      response.locals = { authenticatedAppUser: { pageAccess: ["reservations", "invoices"], permissions: { canViewAmounts: true, isOwner: false } } };
      await getRouteHandler(router, "get", "/:id")({ params: { id: "r" }, query: { documents: "1" } }, response, (error) => { nextError = error; });
      assert.equal(nextError, null);
      assert.deepEqual((response.body as any).linked_documents.contracts, []);
      assert.equal((response.body as any).linked_documents.invoices.length, 2);
    }
  } finally {
    prisma.reservation.findUnique = original.reservationFindUnique;
    prisma.reservation.findMany = original.reservationFindMany;
    prisma.contrat.findMany = original.contractFindMany;
    prisma.facture.findMany = original.invoiceFindMany;
    prisma.bookingPayment.findMany = original.bookingPaymentFindMany;
    prisma.$queryRaw = original.queryRaw;
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }
});

test("les imports récents utilisent la même fenêtre pour la liste et le compteur", async () => {
  const prismaModule = await import("../src/db/prisma.ts");
  const prisma = prismaModule.default as any;
  const originalFindMany = prisma.reservation.findMany;
  const queries: any[] = [];

  try {
    prisma.reservation.findMany = async (query: any) => {
      queries.push(query);
      return query.select ? [
        { id: "first", stay_group_id: "shared-stay" },
        { id: "second", stay_group_id: "shared-stay" },
        { id: "standalone", stay_group_id: null },
      ] : [];
    };

    const reservationsRouterModule = await import("../src/routes/reservations.ts");
    const countRecent = getRouteHandler(
      reservationsRouterModule.default,
      "get",
      "/recent-imports/count",
    );
    const response = createMockResponse();
    let nextError: unknown = null;

    await countRecent(
      { params: {}, query: {} },
      response,
      (err) => { nextError = err ?? null; },
    );

    assert.equal(nextError, null);
    assert.equal(response.statusCode, 200);
    assert.equal((response.body as any).count, 2);

    const listResponse = createMockResponse();
    const list = getRouteHandler(reservationsRouterModule.default, "get", "/");
    await list({ query: { recentImports: "1" } }, listResponse, (err) => { throw err; });
    await list({ query: { filter: "recent" } }, listResponse, (err) => { throw err; });
    assert.deepEqual(listResponse.body, []);
    assert.deepEqual(queries[1].orderBy, [{ createdAt: "desc" }, { id: "asc" }]);
    for (const { where } of queries) {
      assert.deepEqual(where.origin_system, { in: ["ical", "pump", "booked"] });
      assert.equal(+where.createdAt.lte - +where.createdAt.gte, 24 * 60 * 60 * 1000);
      assert.equal("date_entree" in where, false);
      assert.equal("date_sortie" in where, false);
    }
  } finally {
    prisma.reservation.findMany = originalFindMany;
  }
});

test("un changement de dates Airbnb ne rajoute pas de nouvelle réservation", async () => {
  const { env } = await import("../src/config/env.ts");
  const { writeIcalConflictRecords } = await import("../src/services/icalConflicts.ts");
  const { buildNewReservations } = await import("../src/services/dailyReservationEmail.ts");
  const prisma = (await import("../src/db/prisma.ts")).default as any;
  const router = (await import("../src/routes/reservations.ts")).default;
  const countRecent = getRouteHandler(router, "get", "/recent-imports/count");
  const originalFindMany = prisma.reservation.findMany;
  const conflictsPath = path.join(env.DATA_DIR, "ical-conflicts.json");
  const backup = existsSync(conflictsPath) ? readFileSync(conflictsPath) : null;
  const now = new Date();
  const current = {
    reservation_id: "original", gite_id: "gite-1", gite_nom: "Gîte test", hote_nom: "Voyageur test",
    date_entree: "2027-01-08", date_sortie: "2027-01-10", source_paiement: "Airbnb",
    airbnb_url: null, commentaire: null, origin_system: "ical", origin_reference: "stay@airbnb.com",
  };
  const duplicate = {
    id: "duplicate", gite_id: "gite-1", stay_group_id: null, origin_system: "pump",
    origin_reference: "12345|HM12345678", airbnb_url: null, hote_nom: current.hote_nom,
    date_entree: new Date("2027-01-15"), date_sortie: new Date("2027-01-17"),
    createdAt: new Date(+now - 60_000), nb_nuits: 2, prix_total: 200, source_paiement: "Airbnb",
  };
  const newReservation = { ...duplicate, id: "new", origin_reference: "12345|HM87654321" };
  const otherGite = { ...duplicate, id: "other-gite", gite_id: "gite-2" };

  try {
    writeIcalConflictRecords([{
      id: "moved", type: "modified", status: "open", fingerprint: "moved-dates",
      reservation_id: current.reservation_id, gite_id: current.gite_id, detected_at: now.toISOString(),
      updated_at: now.toISOString(), resolved_at: null, resolution_action: null,
      reservation_snapshot: current,
      incoming_snapshot: {
        ...current, reservation_id: "incoming", hote_nom: null, date_entree: "2027-01-15", date_sortie: "2027-01-17",
        description: "Reservation URL: https://www.airbnb.com/hosting/reservations/details/HM12345678",
      },
    }]);
    prisma.reservation.findMany = async ({ where }: any) => where.id?.in
      ? [{ id: current.reservation_id, gite_id: current.gite_id }]
      : [duplicate, newReservation, otherGite];

    const response = createMockResponse();
    await countRecent({ params: {}, query: {} }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 200);
    assert.equal((response.body as { count: number }).count, 2);

    const newReservations = await buildNewReservations(new Date(+now - 86_400_000), now);
    assert.deepEqual(newReservations.map((reservation) => reservation.id), ["new", "other-gite"]);

    prisma.reservation.findMany = async ({ where }: any) => where.id?.in
      ? [{ id: current.reservation_id, gite_id: current.gite_id }]
      : [duplicate];
    const listResponse = createMockResponse();
    const list = getRouteHandler(router, "get", "/");
    await list({ query: { filter: "recent" } }, listResponse, (error) => { throw error; });
    assert.deepEqual(listResponse.body, []);
  } finally {
    prisma.reservation.findMany = originalFindMany;
    if (backup) writeFileSync(conflictsPath, backup);
    else rmSync(conflictsPath, { force: true });
  }
});

test("les files de suivi couvrent toutes les périodes et interprètent les anciens segments", async () => {
  const prisma = (await import("../src/db/prisma.ts")).default as any;
  const originalFindMany = prisma.reservation.findMany;
  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "";
  const segment = {
    id: "first-segment",
    gite_id: "g1",
    stay_group_id: "group",
    date_entree: new Date("2025-01-30"),
    date_sortie: new Date("2025-02-01"),
    hote_nom: "Séjour à contrôler",
    commentaire: "Note du début de séjour",
  };
  const marked = {
    ...segment,
    id: "marked-segment",
    date_entree: new Date("2025-02-01"),
    date_sortie: new Date("2025-02-03"),
    commentaire: " [ICAL_TO_VERIFY] \r\nNote de fin de séjour",
  };
  const literal = { ...segment, id: "literal", stay_group_id: null, commentaire: "Exemple de texte [ICAL_TO_VERIFY] dans une note." };
  const unassigned = { ...segment, id: "unassigned", stay_group_id: null, gite_id: null, placeholder_id: "unknown-property" };
  const mixedGroup = { ...marked, gite_id: null };
  let filter = "needs-review";

  try {
    prisma.reservation.findMany = async ({ where }: any) => {
      if (where.stay_group_id) {
        assert.deepEqual(where.stay_group_id, { in: ["group"] });
        return [segment, filter === "unassigned" ? mixedGroup : marked];
      }
      if (filter === "needs-review") {
        assert.deepEqual(where, { commentaire: { contains: "[ICAL_TO_VERIFY]" } });
        return [marked, literal];
      }
      assert.deepEqual(where, { gite_id: null });
      return [unassigned, mixedGroup];
    };
    const router = (await import("../src/routes/reservations.ts")).default;
    const list = getRouteHandler(router, "get", "/");
    const response = createMockResponse();
    await list({ query: { filter } }, response, (error) => { throw error; });
    const needsReview = response.body as Array<{ id: string; commentaire: string }>;
    assert.deepEqual(needsReview.map(({ id, commentaire }) => ({ id, commentaire })), [
      { id: segment.id, commentaire: "[ICAL_TO_VERIFY]\nNote du début de séjour" },
    ]);

    filter = "unassigned";
    await list({ query: { filter } }, response, (error) => { throw error; });
    const withoutLodging = response.body as Array<{ id: string; placeholder_id: string }>;
    assert.deepEqual(withoutLodging.map(({ id, placeholder_id }) => ({ id, placeholder_id })), [
      { id: unassigned.id, placeholder_id: unassigned.placeholder_id },
    ]);
  } finally {
    prisma.reservation.findMany = originalFindMany;
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }
});

test("PATCH /reservations/:id/ical-verification retire uniquement les marqueurs du séjour", async () => {
  const prisma = (await import("../src/db/prisma.ts")).default as any;
  const originalTransaction = prisma.$transaction;
  const notes = new Map([
    ["r1", "[ICAL_TO_VERIFY]\nNote du premier segment"],
    ["r2", "[ICAL_TO_VERIFY]\nNote du second segment"],
    ["r3", "Texte avec [ICAL_TO_VERIFY] au milieu"],
  ]);
  const data = (id: string) => notes.has(id) ? { id, stay_group_id: "stay-1", commentaire: notes.get(id) } : null;
  const updates: Array<{ id: string; commentaire: string | null }> = [];
  let concurrentEdit = false;

  try {
    prisma.$transaction = async (run: any) => {
      const before = new Map(notes);
      try {
        return await run({ reservation: {
          findUnique: async ({ where }: any) => data(where.id),
          findMany: async ({ where }: any) => {
            assert.deepEqual(where, { stay_group_id: "stay-1" });
            return [...notes.keys()].map(data);
          },
          updateMany: async ({ where, data }: any) => {
            assert.equal(where.commentaire, notes.get(where.id));
            assert.deepEqual(Object.keys(data), ["commentaire"]);
            if (concurrentEdit && where.id === "r2") return { count: 0 };
            notes.set(where.id, data.commentaire);
            updates.push({ id: where.id, commentaire: data.commentaire });
            return { count: 1 };
          },
        } });
      } catch (error) {
        for (const [id, note] of before) notes.set(id, note);
        throw error;
      }
    };
    const router = (await import("../src/routes/reservations.ts")).default;
    const verify = getRouteHandler(router, "patch", "/:id/ical-verification");
    const call = async (id: string) => {
      const response = createMockResponse();
      await verify({ params: { id } }, response, (error) => { throw error; });
      return response;
    };

    concurrentEdit = true;
    assert.equal((await call("r1")).statusCode, 409);
    assert.equal(notes.get("r1"), "[ICAL_TO_VERIFY]\nNote du premier segment");
    concurrentEdit = false;
    updates.length = 0;
    assert.deepEqual((await call("r1")).body, { commentaire: "Note du premier segment" });
    assert.deepEqual(updates, [
      { id: "r1", commentaire: "Note du premier segment" },
      { id: "r2", commentaire: "Note du second segment" },
    ]);
    assert.equal(notes.get("r3"), "Texte avec [ICAL_TO_VERIFY] au milieu");
    assert.deepEqual((await call("r1")).body, { commentaire: "Note du premier segment" });
    assert.equal(updates.length, 2);
    assert.equal((await call("absente")).statusCode, 404);
  } finally {
    prisma.$transaction = originalTransaction;
  }
});

test("PATCH /reservations/:id/source met à jour toute la réservation regroupée", async () => {
  const envBackup = {
    DATABASE_URL: process.env.DATABASE_URL,
  };
  process.env.DATABASE_URL = "";

  const prismaModule = await import("../src/db/prisma.ts");
  const prisma = prismaModule.default as any;
  const original = {
    reservationFindUnique: prisma.reservation.findUnique,
    reservationUpdateMany: prisma.reservation.updateMany,
  };
  let updatedWhere: unknown = null;
  let updatedData: unknown = null;

  try {
    prisma.reservation.findUnique = async ({ include }: any) =>
      include
        ? {
            id: "r1",
            stay_group_id: "stay-1",
            gite_id: "g1",
            placeholder_id: null,
            hote_nom: "Client direct",
            date_entree: new Date("2026-07-25T00:00:00.000Z"),
            date_sortie: new Date("2026-07-30T00:00:00.000Z"),
            nb_nuits: 5,
            nb_adultes: 2,
            nb_enfants_2_17: 0,
            prix_par_nuit: 75,
            prix_total: 375,
            source_paiement: "Virement",
            commentaire: null,
            frais_optionnels_montant: 0,
            frais_optionnels_libelle: null,
            frais_optionnels_declares: false,
            options: "{}",
            gite: { id: "g1", nom: "Gîte", prefixe_contrat: "G", ordre: 1 },
            placeholder: null,
          }
        : { id: "r1", stay_group_id: "stay-1" };
    prisma.reservation.updateMany = async ({ where, data }: any) => {
      updatedWhere = where;
      updatedData = data;
      return { count: 2 };
    };

    const reservationsRouterModule = await import("../src/routes/reservations.ts");
    const patchReservationSource = getRouteHandler(
      reservationsRouterModule.default,
      "patch",
      "/:id/source",
    );
    const response = createMockResponse();
    let nextError: unknown = null;

    await patchReservationSource(
      {
        params: { id: "r1" },
        query: {},
        body: { source_paiement: "Virement" },
      },
      response,
      (err) => {
        nextError = err ?? null;
      },
    );

    assert.equal(nextError, null);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(updatedWhere, { stay_group_id: "stay-1" });
    assert.deepEqual(updatedData, { source_paiement: "Virement" });
    assert.equal((response.body as any).source_paiement, "Virement");
  } finally {
    prisma.reservation.findUnique = original.reservationFindUnique;
    prisma.reservation.updateMany = original.reservationUpdateMany;
    if (envBackup.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = envBackup.DATABASE_URL;
  }
});

test("POST /reservations conserve un séjour qui chevauche deux années en une seule réservation", async () => {
  const envBackup = {
    DATABASE_URL: process.env.DATABASE_URL,
  };
  process.env.DATABASE_URL = "";

  const prismaModule = await import("../src/db/prisma.ts");
  const prisma = prismaModule.default as any;
  const original = {
    giteFindUnique: prisma.gite.findUnique,
    giteUpdate: prisma.gite.update,
    bookingRequestFindFirst: prisma.bookingRequest.findFirst,
    reservationFindMany: prisma.reservation.findMany,
    reservationCreate: prisma.reservation.create,
    runtimeSettingFindFirst: prisma.organizationRuntimeSetting.findFirst,
    transaction: prisma.$transaction,
  };

  const createdRows: any[] = [];

  try {
    prisma.organizationRuntimeSetting.findFirst = async () => null;
    prisma.gite.findUnique = async () => ({ id: "g1", airbnb_listing_id: null });
    prisma.reservation.findMany = async () => [];
    prisma.gite.update = async () => ({});
    prisma.bookingRequest.findFirst = async () => null;
    prisma.reservation.create = async ({ data }: any) => {
      createdRows.push(data);
      return {
        id: `r${createdRows.length}`,
        ...data,
        gite: { id: "g1", nom: "Gîte", prefixe_contrat: "G", ordre: 1 },
        placeholder: null,
      };
    };
    prisma.$transaction = async (operations: any) => {
      if (Array.isArray(operations)) return Promise.all(operations);
      return operations(prisma);
    };

    const reservationsRouterModule = await import("../src/routes/reservations.ts");
    const postReservation = getRouteHandler(reservationsRouterModule.default, "post", "/");
    const response = createMockResponse();
    let nextError: unknown = null;

    await postReservation(
      {
        body: {
          gite_id: "g1",
          hote_nom: "Client réveillon",
          date_entree: "2026-12-29",
          date_sortie: "2027-01-03",
          nb_adultes: 2,
          nb_enfants_2_17: 0,
          prix_total: 1750,
          price_driver: "total",
          source_paiement: "A définir",
          frais_optionnels_montant: 0,
          frais_optionnels_declares: false,
          options: {},
        },
        params: {},
        query: {},
      },
      response,
      (err) => {
        nextError = err ?? null;
      },
    );

    assert.equal(nextError, null);
    assert.equal(response.statusCode, 201);
    assert.equal(createdRows.length, 1);
    assert.equal(createdRows[0].nb_nuits, 5);
    assert.equal(Number(createdRows[0].prix_total), 1750);
    assert.equal((response.body as any).created_reservations, undefined);
  } finally {
    prisma.gite.findUnique = original.giteFindUnique;
    prisma.gite.update = original.giteUpdate;
    prisma.bookingRequest.findFirst = original.bookingRequestFindFirst;
    prisma.reservation.findMany = original.reservationFindMany;
    prisma.reservation.create = original.reservationCreate;
    prisma.organizationRuntimeSetting.findFirst = original.runtimeSettingFindFirst;
    prisma.$transaction = original.transaction;
    if (envBackup.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = envBackup.DATABASE_URL;
  }
});

test("GET /reservations/prefill/:id agrège les anciens segments d'un même séjour", async () => {
  const envBackup = {
    DATABASE_URL: process.env.DATABASE_URL,
  };
  process.env.DATABASE_URL = "";

  const prismaModule = await import("../src/db/prisma.ts");
  const prisma = prismaModule.default as any;
  const original = {
    reservationFindUnique: prisma.reservation.findUnique,
    reservationFindMany: prisma.reservation.findMany,
  };

  const firstSegment = {
    id: "r-dec",
    gite_id: "g1",
    stay_group_id: "stay-1",
    placeholder_id: null,
    origin_system: "app",
    origin_reference: null,
    export_to_ical: true,
    airbnb_url: null,
    hote_nom: "Client réveillon",
    telephone: "0600000000",
    email: "client@example.com",
    date_entree: new Date("2026-12-29T00:00:00.000Z"),
    date_sortie: new Date("2027-01-01T00:00:00.000Z"),
    nb_nuits: 3,
    nb_adultes: 2,
    nb_enfants_2_17: 1,
    prix_par_nuit: 350,
    prix_total: 1050,
    source_paiement: "A définir",
    commentaire: null,
    remise_montant: 0,
    commission_channel_mode: "euro",
    commission_channel_value: 0,
    frais_optionnels_montant: 30,
    frais_optionnels_libelle: "Draps",
    frais_optionnels_declares: true,
    options: "{}",
    energy_consumption_kwh: 0,
    energy_cost_eur: 0,
    energy_price_per_kwh: null,
    energy_tracking: "[]",
    gite: { id: "g1", nom: "Gîte", prefixe_contrat: "G", ordre: 1 },
    placeholder: null,
  };
  const secondSegment = {
    ...firstSegment,
    id: "r-jan",
    date_entree: new Date("2027-01-01T00:00:00.000Z"),
    date_sortie: new Date("2027-01-03T00:00:00.000Z"),
    nb_nuits: 2,
    prix_total: 700,
    frais_optionnels_montant: 20,
  };

  try {
    prisma.reservation.findUnique = async () => secondSegment;
    prisma.reservation.findMany = async ({ where }: any) => {
      if (where?.stay_group_id === "stay-1") return [firstSegment, secondSegment];
      return [];
    };

    const reservationsRouterModule = await import("../src/routes/reservations.ts");
    const prefillReservation = getRouteHandler(reservationsRouterModule.default, "get", "/prefill/:id");
    const response = createMockResponse();
    let nextError: unknown = null;

    await prefillReservation(
      { params: { id: "r-jan" }, query: {}, body: {} },
      response,
      (err) => {
        nextError = err ?? null;
      },
    );

    assert.equal(nextError, null);
    assert.equal(response.statusCode, 200);
    assert.equal((response.body as any).id, "r-dec");
    assert.equal(new Date((response.body as any).date_entree).toISOString(), "2026-12-29T00:00:00.000Z");
    assert.equal(new Date((response.body as any).date_sortie).toISOString(), "2027-01-03T00:00:00.000Z");
    assert.equal((response.body as any).nb_nuits, 5);
    assert.equal((response.body as any).prix_total, 1750);
    assert.equal((response.body as any).prix_par_nuit, 350);
    assert.equal((response.body as any).frais_optionnels_montant, 50);
  } finally {
    prisma.reservation.findUnique = original.reservationFindUnique;
    prisma.reservation.findMany = original.reservationFindMany;
    if (envBackup.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = envBackup.DATABASE_URL;
  }
});
