import { DEFAULT_TOURIST_TAX_COLLECTION } from "@contrats/shared";
import assert from "node:assert/strict";
import test from "node:test";
import prisma from "../src/db/prisma.ts";
import bookedRouter from "../src/routes/bookingRequests.ts";
import { BookedValidationError, computeSeasonQuote } from "../src/services/booked.ts";

const getRouteHandler = (router: any, method: "get" | "post", routePath: string) => {
  const layer = router.stack.find(
    (item: any) => item.route?.path === routePath && item.route?.methods?.[method]
  );
  assert.ok(layer, `Route introuvable: ${method.toUpperCase()} ${routePath}`);
  return layer.route.stack[0].handle as (req: any, res: any, next: (err?: unknown) => void) => Promise<void>;
};

const createMockResponse = () => ({
  statusCode: 200,
  body: null as unknown,
  status(code: number) {
    this.statusCode = code;
    return this;
  },
  json(payload: unknown) {
    this.body = payload;
    return this;
  },
});

test("computeSeasonQuote calcule un séjour multi-saisons nuit par nuit", async () => {
  const quote = await computeSeasonQuote({
    gite: {
      id: "g1",
      capacite_max: 6,
      nb_adultes_max: 4,
      nb_enfants_max: 2,
      taxe_sejour_par_personne_par_nuit: 1.5,
      options_draps_par_lit: 12,
      options_linge_toilette_par_personne: 8,
      options_menage_forfait: 20,
      options_depart_tardif_forfait: 15,
      options_chiens_forfait: 5,
      arrhes_taux_defaut: 0.2,
      regle_animaux_acceptes: true,
      regle_bois_premiere_flambee: false,
      regle_tiers_personnes_info: false,
    },
    dateEntree: new Date("2026-07-30T00:00:00.000Z"),
    dateSortie: new Date("2026-08-02T00:00:00.000Z"),
    nbAdultes: 2,
    nbEnfants: 1,
    options: {
      menage: { enabled: true },
      chiens: { enabled: true, nb: 1 },
    },
    seasonRates: [
      {
        id: "s1",
        gite_id: "g1",
        date_debut: new Date("2026-07-01T00:00:00.000Z"),
        date_fin: new Date("2026-08-01T00:00:00.000Z"),
        prix_par_nuit: 100,
        min_nuits: 2,
        ordre: 0,
      },
      {
        id: "s2",
        gite_id: "g1",
        date_debut: new Date("2026-08-01T00:00:00.000Z"),
        date_fin: new Date("2026-09-01T00:00:00.000Z"),
        prix_par_nuit: 140,
        min_nuits: 2,
        ordre: 1,
      },
    ],
  });

  assert.equal(quote.nb_nuits, 3);
  assert.equal(quote.montant_hebergement, 340);
  assert.equal(quote.total_options, 35);
  assert.equal(quote.taxe_sejour, 9);
  assert.equal(quote.total_global, 375);
  assert.deepEqual(quote.nightly_breakdown.map((item) => item.prix_par_nuit), [100, 100, 140]);
});

test("computeSeasonQuote refuse un séjour avec trou tarifaire", async () => {
  await assert.rejects(
    () =>
      computeSeasonQuote({
        gite: {
          id: "g1",
          capacite_max: 4,
          nb_adultes_max: 4,
          nb_enfants_max: 0,
          taxe_sejour_par_personne_par_nuit: 0,
          options_draps_par_lit: 0,
          options_linge_toilette_par_personne: 0,
          options_menage_forfait: 0,
          options_depart_tardif_forfait: 0,
          options_chiens_forfait: 0,
          arrhes_taux_defaut: 0.2,
          regle_animaux_acceptes: false,
          regle_bois_premiere_flambee: false,
          regle_tiers_personnes_info: false,
        },
        dateEntree: new Date("2026-07-30T00:00:00.000Z"),
        dateSortie: new Date("2026-08-02T00:00:00.000Z"),
        nbAdultes: 2,
        nbEnfants: 0,
        seasonRates: [
          {
            id: "s1",
            gite_id: "g1",
            date_debut: new Date("2026-07-01T00:00:00.000Z"),
            date_fin: new Date("2026-07-31T00:00:00.000Z"),
            prix_par_nuit: 100,
            min_nuits: 1,
            ordre: 0,
          },
        ],
      }),
    (error: unknown) =>
      error instanceof BookedValidationError && error.code === "season_gap"
  );
});

test("computeSeasonQuote adapte le minimum à la disponibilité restante", async () => {
  const quote = await computeSeasonQuote({
    gite: {
      id: "g1",
      capacite_max: 4,
      nb_adultes_max: 4,
      nb_enfants_max: 0,
      taxe_sejour_par_personne_par_nuit: 0,
      options_draps_par_lit: 0,
      options_linge_toilette_par_personne: 0,
      options_menage_forfait: 0,
      options_depart_tardif_forfait: 0,
      options_chiens_forfait: 0,
      arrhes_taux_defaut: 0.2,
      regle_animaux_acceptes: false,
      regle_bois_premiere_flambee: false,
      regle_tiers_personnes_info: false,
    },
    dateEntree: new Date("2026-10-27T00:00:00.000Z"),
    dateSortie: new Date("2026-10-31T00:00:00.000Z"),
    nbAdultes: 2,
    nbEnfants: 0,
    availableNights: 4,
    seasonRates: [
      {
        id: "s1",
        gite_id: "g1",
        date_debut: new Date("2026-10-01T00:00:00.000Z"),
        date_fin: new Date("2026-11-01T00:00:00.000Z"),
        prix_par_nuit: 80,
        min_nuits: 6,
        ordre: 0,
      },
    ],
  });

  assert.equal(quote.nb_nuits, 4);
  assert.equal(quote.required_min_nights, 4);
});

test("GET /booking-requests/pending/count compte les demandes à traiter", async () => {
  const originals = {
    bookingRequestUpdateMany: prisma.bookingRequest.updateMany,
    bookingRequestCount: prisma.bookingRequest.count,
  };
  let countWhere: unknown = null;

  try {
    prisma.bookingRequest.updateMany = async () => ({ count: 0 } as any);
    prisma.bookingRequest.count = async ({ where }: any) => {
      countWhere = where;
      return 3;
    };

    const countPending = getRouteHandler(bookedRouter, "get", "/pending/count");
    const response = createMockResponse();
    let nextError: unknown = null;

    await countPending(
      { params: {}, query: {} },
      response,
      (error) => { nextError = error ?? null; },
    );

    assert.equal(nextError, null);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, { count: 3 });
    assert.deepEqual(countWhere, { status: "pending" });
  } finally {
    prisma.bookingRequest.updateMany = originals.bookingRequestUpdateMany;
    prisma.bookingRequest.count = originals.bookingRequestCount;
  }
});

test("POST /booking-requests/:id/approve crée une réservation booked avec les enfants", async () => {
  const originals = {
    bookingRequestUpdateMany: prisma.bookingRequest.updateMany,
    bookingRequestFindUnique: prisma.bookingRequest.findUnique,
    bookingRequestFindMany: prisma.bookingRequest.findMany,
    bookingRequestUpdate: prisma.bookingRequest.update,
    reservationFindMany: prisma.reservation.findMany,
    $transaction: prisma.$transaction,
  };

  let createdReservationData: any = null;

  try {
    prisma.bookingRequest.updateMany = async () => ({ count: 0 } as any);
    prisma.bookingRequest.findMany = async () => [];
    prisma.reservation.findMany = async () => [];
    prisma.bookingRequest.findUnique = async () => ({
      id: "br1",
      gite_id: "g1",
      approved_reservation_id: null,
      hote_nom: "Client Booked",
      telephone: "0600000000",
      email: null,
      date_entree: new Date("2026-09-10T00:00:00.000Z"),
      date_sortie: new Date("2026-09-14T00:00:00.000Z"),
      nb_nuits: 4,
      nb_adultes: 2,
      nb_enfants_2_17: 2,
      options: JSON.stringify({ menage: { enabled: true } }),
      message_client: "bonjour",
      internal_note: null,
      pricing_snapshot: JSON.stringify({
        nb_nuits: 4,
        montant_hebergement: 520,
        total_options: 20,
        taxe_sejour: 12,
        total_global: 540,
      }),
      status: "pending",
      hold_expires_at: new Date(Date.now() + 60_000),
      decided_at: null,
      decision_note: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      gite: { id: "g1", nom: "Gite booked", email: "owner@example.com" },
      approved_reservation: null,
    } as any);
    prisma.$transaction = async (callback: any) =>
      callback({
        gite: { update: async () => ({ booking_contract_required: false }) },
        reservation: { findFirst: async () => null,
          create: async ({ data }: any) => {
            createdReservationData = data;
            return { id: "r-booked-1" };
          },
        },
        bookingRequest: {
          findFirst: async () => null,
          update: async ({ data }: any) => ({
            id: "br1",
            gite_id: "g1",
            approved_reservation_id: "r-booked-1",
            hote_nom: "Client Booked",
            telephone: "0600000000",
            email: null,
            date_entree: new Date("2026-09-10T00:00:00.000Z"),
            date_sortie: new Date("2026-09-14T00:00:00.000Z"),
            nb_nuits: 4,
            nb_adultes: 2,
            nb_enfants_2_17: 2,
            options: JSON.stringify({ menage: { enabled: true } }),
            message_client: "bonjour",
            internal_note: data.internal_note,
            pricing_snapshot: JSON.stringify({
              nb_nuits: 4,
              montant_hebergement: 520,
              total_options: 20,
              taxe_sejour: 12,
              total_global: 540,
            }),
            status: data.status,
            hold_expires_at: new Date(Date.now() + 60_000),
            decided_at: data.decided_at,
            decision_note: data.decision_note,
            createdAt: new Date(),
            updatedAt: new Date(),
            gite: { id: "g1", nom: "Gite booked", email: "owner@example.com" },
            approved_reservation: {
              id: "r-booked-1",
              hote_nom: "Client Booked",
              date_entree: new Date("2026-09-10T00:00:00.000Z"),
              date_sortie: new Date("2026-09-14T00:00:00.000Z"),
            },
          }),
        },
      });

    const approve = getRouteHandler(bookedRouter, "post", "/:id/approve");
    const response = createMockResponse();
    let nextError: unknown = null;

    await approve(
      {
        params: { id: "br1" },
        body: { decision_note: "OK", internal_note: "Prévoir un lit bébé" },
      },
      response,
      (error) => {
        nextError = error ?? null;
      }
    );

    assert.equal(nextError, null);
    assert.equal(response.statusCode, 200);
    assert.equal(createdReservationData.origin_system, "booked");
    assert.equal(createdReservationData.nb_enfants_2_17, 2);
    assert.equal(createdReservationData.prix_total, 520);
    assert.equal(
      createdReservationData.commentaire,
      "Prévoir un lit bébé\n\nMessage du client : bonjour",
    );
  } finally {
    prisma.bookingRequest.updateMany = originals.bookingRequestUpdateMany;
    prisma.bookingRequest.findUnique = originals.bookingRequestFindUnique;
    prisma.bookingRequest.findMany = originals.bookingRequestFindMany;
    prisma.bookingRequest.update = originals.bookingRequestUpdate;
    prisma.reservation.findMany = originals.reservationFindMany;
    prisma.$transaction = originals.$transaction;
  }
});

test("POST /booking-requests/:id/internal-note sauvegarde la note sur la demande", async () => {
  const originals = {
    bookingRequestFindUnique: prisma.bookingRequest.findUnique,
    bookingRequestUpdate: prisma.bookingRequest.update,
  };
  let updateData: any = null;
  const pendingRequest = {
    id: "br-note",
    gite_id: "g1",
    approved_reservation_id: null,
    hote_nom: "Client Booked",
    telephone: null,
    email: null,
    date_entree: new Date("2026-09-10T00:00:00.000Z"),
    date_sortie: new Date("2026-09-12T00:00:00.000Z"),
    nb_nuits: 2,
    nb_adultes: 2,
    nb_enfants_2_17: 0,
    options: "{}",
    message_client: null,
    internal_note: null,
    pricing_snapshot: JSON.stringify({ nb_nuits: 2, montant_hebergement: 200 }),
    status: "pending",
    hold_expires_at: new Date(Date.now() + 60_000),
    decided_at: null,
    decision_note: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    gite: { id: "g1", nom: "La Grée", email: "owner@example.com", photos: [] },
    approved_reservation: null,
  };

  try {
    prisma.bookingRequest.findUnique = async () => pendingRequest as any;
    prisma.bookingRequest.update = async ({ data }: any) => {
      updateData = data;
      return { ...pendingRequest, ...data } as any;
    };

    const saveInternalNote = getRouteHandler(bookedRouter, "post", "/:id/internal-note");
    const response = createMockResponse();
    let nextError: unknown = null;

    await saveInternalNote(
      { params: { id: pendingRequest.id }, body: { internal_note: "Arrivée tardive" } },
      response,
      (error) => { nextError = error ?? null; },
    );

    assert.equal(nextError, null);
    assert.equal(response.statusCode, 200);
    assert.equal(updateData.internal_note, "Arrivée tardive");
    assert.equal((response.body as any).internal_note, "Arrivée tardive");
  } finally {
    prisma.bookingRequest.findUnique = originals.bookingRequestFindUnique;
    prisma.bookingRequest.update = originals.bookingRequestUpdate;
  }
});

test("POST /booking-requests/:id/dates met a jour les dates et recalcule le devis", async () => {
  const originals = {
    bookingRequestUpdateMany: prisma.bookingRequest.updateMany,
    bookingRequestFindUnique: prisma.bookingRequest.findUnique,
    bookingRequestFindMany: prisma.bookingRequest.findMany,
    bookingRequestUpdate: prisma.bookingRequest.update,
    reservationFindMany: prisma.reservation.findMany,
    giteFindUnique: prisma.gite.findUnique,
    giteSeasonRateFindMany: prisma.giteSeasonRate.findMany,
    fetch: globalThis.fetch,
  };

  let updateData: any = null;

  try {
    prisma.bookingRequest.updateMany = async () => ({ count: 0 } as any);
    prisma.bookingRequest.findMany = async () => [];
    prisma.reservation.findMany = async () => [];
    prisma.giteSeasonRate.findMany = async () => [
      {
        id: "rate-1",
        gite_id: "g1",
        date_debut: new Date("2026-09-01T00:00:00.000Z"),
        date_fin: new Date("2026-10-01T00:00:00.000Z"),
        prix_par_nuit: 100,
        min_nuits: 1,
        ordre: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ] as any;
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ results: [] }),
    } as any);
    prisma.gite.findUnique = async () => ({
      id: "g1",
      capacite_max: 6,
      nb_adultes_max: 4,
      nb_enfants_max: 2,
      prix_nuit_liste: "[]",
      prix_nuit_basse_saison: 80,
      prix_nuit_haute_saison: 120,
      min_nuits_toute_annee: 1,
      min_nuits_vacances_scolaires: 2,
      min_nuits_juillet_aout: 7,
      taxe_sejour_par_personne_par_nuit: 1.5,
      options_draps_par_lit: 0,
      options_linge_toilette_par_personne: 0,
      options_menage_forfait: 20,
      options_depart_tardif_forfait: 0,
      options_chiens_forfait: 0,
      arrhes_taux_defaut: 0.2,
      regle_animaux_acceptes: false,
      regle_bois_premiere_flambee: false,
      regle_tiers_personnes_info: false,
    } as any);
    prisma.bookingRequest.findUnique = async () => ({
      id: "br1",
      gite_id: "g1",
      approved_reservation_id: null,
      hote_nom: "Client Booked",
      telephone: "0600000000",
      email: null,
      date_entree: new Date("2026-09-10T00:00:00.000Z"),
      date_sortie: new Date("2026-09-12T00:00:00.000Z"),
      nb_nuits: 2,
      nb_adultes: 2,
      nb_enfants_2_17: 1,
      options: JSON.stringify({ menage: { enabled: true } }),
      message_client: null,
      pricing_snapshot: JSON.stringify({
        nb_nuits: 2,
        montant_hebergement: 200,
        total_options: 20,
        taxe_sejour: 6,
        total_global: 220,
      }),
      status: "pending",
      hold_expires_at: new Date(Date.now() + 60_000),
      decided_at: null,
      decision_note: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      gite: { id: "g1", nom: "Gite booked", email: "owner@example.com" },
      approved_reservation: null,
    } as any);
    prisma.bookingRequest.update = async ({ data }: any) => {
      updateData = data;
      return {
        id: "br1",
        gite_id: "g1",
        hote_nom: "Client Booked",
        telephone: "0600000000",
        email: null,
        date_entree: data.date_entree,
        date_sortie: data.date_sortie,
        nb_nuits: data.nb_nuits,
        nb_adultes: 2,
        nb_enfants_2_17: 1,
        options: JSON.stringify({ menage: { enabled: true } }),
        message_client: null,
        pricing_snapshot: data.pricing_snapshot,
        status: "pending",
        hold_expires_at: new Date(Date.now() + 60_000),
        decided_at: null,
        decision_note: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        gite: { id: "g1", nom: "Gite booked", email: "owner@example.com" },
        approved_reservation: null,
      };
    };

    const updateDates = getRouteHandler(bookedRouter, "post", "/:id/dates");
    const response = createMockResponse();
    let nextError: unknown = null;

    await updateDates(
      {
        params: { id: "br1" },
        body: { date_entree: "2026-09-14", date_sortie: "2026-09-17" },
      },
      response,
      (error) => {
        nextError = error ?? null;
      }
    );

    assert.equal(nextError, null);
    assert.equal(response.statusCode, 200);
    assert.equal(updateData.nb_nuits, 3);
    assert.equal(updateData.date_entree.toISOString().slice(0, 10), "2026-09-14");
    assert.equal(updateData.date_sortie.toISOString().slice(0, 10), "2026-09-17");

    const pricingSnapshot =
      typeof updateData.pricing_snapshot === "string"
        ? JSON.parse(updateData.pricing_snapshot)
        : updateData.pricing_snapshot;
    assert.equal(pricingSnapshot.nb_nuits, 3);
    assert.equal(pricingSnapshot.montant_hebergement, 300);
    assert.equal(pricingSnapshot.total_options, 20);
    assert.equal(pricingSnapshot.taxe_sejour, 9);
    assert.equal(pricingSnapshot.total_global, 320);
  } finally {
    prisma.bookingRequest.updateMany = originals.bookingRequestUpdateMany;
    prisma.bookingRequest.findUnique = originals.bookingRequestFindUnique;
    prisma.bookingRequest.findMany = originals.bookingRequestFindMany;
    prisma.bookingRequest.update = originals.bookingRequestUpdate;
    prisma.reservation.findMany = originals.reservationFindMany;
    prisma.gite.findUnique = originals.giteFindUnique;
    prisma.giteSeasonRate.findMany = originals.giteSeasonRateFindMany;
    globalThis.fetch = originals.fetch;
  }
});

test("POST /booking-requests/:id/refresh réactive une demande expirée après vérification", async () => {
  const originals = {
    bookingRequestUpdateMany: prisma.bookingRequest.updateMany,
    bookingRequestFindUnique: prisma.bookingRequest.findUnique,
    bookingRequestFindMany: prisma.bookingRequest.findMany,
    bookingRequestUpdate: prisma.bookingRequest.update,
    reservationFindMany: prisma.reservation.findMany,
    giteFindUnique: prisma.gite.findUnique,
    giteSeasonRateFindMany: prisma.giteSeasonRate.findMany,
    fetch: globalThis.fetch,
  };

  let updateData: any = null;
  const expiredRequest = {
    id: "br-expired",
    gite_id: "g1",
    approved_reservation_id: null,
    hote_nom: "Client à réactiver",
    telephone: "0600000000",
    email: null,
    date_entree: new Date("2026-10-10T00:00:00.000Z"),
    date_sortie: new Date("2026-10-13T00:00:00.000Z"),
    nb_nuits: 3,
    nb_adultes: 2,
    nb_enfants_2_17: 0,
    options: JSON.stringify({ menage: { enabled: true } }),
    message_client: null,
    pricing_snapshot: JSON.stringify({ nb_nuits: 3, montant_hebergement: 240 }),
    status: "expired",
    contract_required: false,
    hold_expires_at: new Date("2026-09-28T00:00:00.000Z"),
    decided_at: new Date("2026-09-28T00:00:00.000Z"),
    decision_note: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    gite: {
      id: "g1",
      nom: "La Grée",
      booking_contract_required: true,
      email: "owner@example.com",
      photos: [{ id: "photo-1", url: "/photo.jpg", is_primary: true }],
    },
    approved_reservation: null,
  };

  try {
    prisma.bookingRequest.updateMany = async () => ({ count: 0 } as any);
    prisma.bookingRequest.findUnique = async () => expiredRequest as any;
    prisma.bookingRequest.findMany = async () => [];
    prisma.reservation.findMany = async () => [];
    prisma.giteSeasonRate.findMany = async () => [{
      id: "rate-1",
      gite_id: "g1",
      date_debut: new Date("2026-10-01T00:00:00.000Z"),
      date_fin: new Date("2026-11-01T00:00:00.000Z"),
      prix_par_nuit: 100,
      min_nuits: 1,
      ordre: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }] as any;
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ results: [] }) } as any);
    prisma.gite.findUnique = async () => ({
      id: "g1",
      capacite_max: 4,
      nb_adultes_max: 4,
      nb_enfants_max: 0,
      prix_nuit_liste: "[]",
      prix_nuit_basse_saison: 80,
      prix_nuit_haute_saison: 120,
      min_nuits_toute_annee: 1,
      min_nuits_vacances_scolaires: 2,
      min_nuits_juillet_aout: 7,
      taxe_sejour_par_personne_par_nuit: 1.5,
      options_draps_par_lit: 0,
      options_linge_toilette_par_personne: 0,
      options_menage_forfait: 20,
      options_depart_tardif_forfait: 0,
      options_chiens_forfait: 0,
      arrhes_taux_defaut: 0.2,
      regle_animaux_acceptes: false,
      regle_bois_premiere_flambee: false,
      regle_tiers_personnes_info: false,
    } as any);
    prisma.bookingRequest.update = async ({ data }: any) => {
      updateData = data;
      return { ...expiredRequest, ...data } as any;
    };

    const refresh = getRouteHandler(bookedRouter, "post", "/:id/refresh");
    const response = createMockResponse();
    let nextError: unknown = null;
    const startedAt = Date.now();

    await refresh(
      { params: { id: expiredRequest.id }, body: {} },
      response,
      (error) => { nextError = error ?? null; },
    );

    assert.equal(nextError, null);
    assert.equal(response.statusCode, 200);
    assert.equal(updateData.status, "pending");
    assert.equal((response.body as any).contract_required, true);
    assert.equal(updateData.decided_at, null);
    assert.equal(updateData.decision_note, null);
    assert.ok(updateData.hold_expires_at.getTime() >= startedAt + 23 * 60 * 60 * 1000);
    assert.equal(updateData.nb_nuits, 3);
    const pricingSnapshot = typeof updateData.pricing_snapshot === "string"
      ? JSON.parse(updateData.pricing_snapshot)
      : updateData.pricing_snapshot;
    assert.equal(pricingSnapshot.montant_hebergement, 300);
    assert.equal(pricingSnapshot.total_options, 20);
  } finally {
    prisma.bookingRequest.updateMany = originals.bookingRequestUpdateMany;
    prisma.bookingRequest.findUnique = originals.bookingRequestFindUnique;
    prisma.bookingRequest.findMany = originals.bookingRequestFindMany;
    prisma.bookingRequest.update = originals.bookingRequestUpdate;
    prisma.reservation.findMany = originals.reservationFindMany;
    prisma.gite.findUnique = originals.giteFindUnique;
    prisma.giteSeasonRate.findMany = originals.giteSeasonRateFindMany;
    globalThis.fetch = originals.fetch;
  }
});

test("POST /booking-requests/:id/refresh refuse une période devenue indisponible", async () => {
  const originals = {
    bookingRequestUpdateMany: prisma.bookingRequest.updateMany,
    bookingRequestFindUnique: prisma.bookingRequest.findUnique,
    bookingRequestFindMany: prisma.bookingRequest.findMany,
    bookingRequestUpdate: prisma.bookingRequest.update,
    reservationFindMany: prisma.reservation.findMany,
  };
  let updateCalled = false;

  try {
    prisma.bookingRequest.updateMany = async () => ({ count: 0 } as any);
    prisma.bookingRequest.findUnique = async () => ({
      id: "br-expired",
      gite_id: "g1",
      status: "expired",
      date_entree: new Date("2026-10-10T00:00:00.000Z"),
      date_sortie: new Date("2026-10-13T00:00:00.000Z"),
      gite: { id: "g1", nom: "La Grée", photos: [] },
      approved_reservation: null,
    } as any);
    prisma.bookingRequest.findMany = async () => [];
    prisma.reservation.findMany = async () => [{
      id: "reservation-conflict",
      hote_nom: "Autre client",
      date_entree: new Date("2026-10-11T00:00:00.000Z"),
      date_sortie: new Date("2026-10-14T00:00:00.000Z"),
    }] as any;
    prisma.bookingRequest.update = async () => {
      updateCalled = true;
      return {} as any;
    };

    const refresh = getRouteHandler(bookedRouter, "post", "/:id/refresh");
    const response = createMockResponse();
    let nextError: unknown = null;

    await refresh(
      { params: { id: "br-expired" }, body: {} },
      response,
      (error) => { nextError = error ?? null; },
    );

    assert.equal(nextError, null);
    assert.equal(response.statusCode, 409);
    assert.equal((response.body as any).code, "reservation_conflict");
    assert.equal(updateCalled, false);
  } finally {
    prisma.bookingRequest.updateMany = originals.bookingRequestUpdateMany;
    prisma.bookingRequest.findUnique = originals.bookingRequestFindUnique;
    prisma.bookingRequest.findMany = originals.bookingRequestFindMany;
    prisma.bookingRequest.update = originals.bookingRequestUpdate;
    prisma.reservation.findMany = originals.reservationFindMany;
  }
});

test("la réservation directe applique la taxe du gîte et conserve son barème dans le devis", async () => {
  const settings = { version: 1, classified: true, stars: 3, included: false, fixed_rate: 1.5, percentage: 4, cap: 4, additional_percentage: 0, accommodation_vat_rate: 0, authority: "Collectivité fictive", effective_from: "2026-01-01" };
  const gite = { id: "tax-gite", capacite_max: 6, nb_adultes_max: 4, nb_enfants_max: 2, taxe_sejour_par_personne_par_nuit: 1.5, taxe_sejour_config: JSON.stringify(settings), options_draps_par_lit: 0, options_linge_toilette_par_personne: 0, options_menage_forfait: 0, options_depart_tardif_forfait: 0, options_chiens_forfait: 0, arrhes_taux_defaut: 0.2, regle_animaux_acceptes: false, regle_bois_premiere_flambee: false, regle_tiers_personnes_info: false };
  const params = { collectionSettings: DEFAULT_TOURIST_TAX_COLLECTION, gite, dateEntree: new Date("2026-07-10"), dateSortie: new Date("2026-07-12"), nbAdultes: 2, nbEnfants: 0, seasonRates: [{ id: "rate-tax", gite_id: gite.id, date_debut: new Date("2026-01-01"), date_fin: new Date("2027-01-01"), prix_par_nuit: 175, min_nuits: 1, ordre: 0 }] };
  const quote = await computeSeasonQuote(params);
  assert.equal(quote.total_global, 356);
  assert.equal(quote.taxe_sejour, 6);
  assert.equal(quote.tourist_tax?.collector, "host");
  const included = await computeSeasonQuote({ ...params, gite: { ...gite, taxe_sejour_config: JSON.stringify({ ...settings, included: true }) } });
  assert.equal(included.total_global, 350);
  assert.equal(included.tourist_tax_result?.accommodation_amount, 344);
});
