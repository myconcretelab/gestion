import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import express from "express";
import type { Server } from "node:http";

const temp = fs.mkdtempSync(
  path.join(os.tmpdir(), "contrats-invoice-lifecycle-"),
);
const serverRoot = path.resolve(
  process.cwd().endsWith(`${path.sep}server`)
    ? process.cwd()
    : path.join(process.cwd(), "server"),
);
const postgresUrl = process.env.TEST_INVOICE_POSTGRES_URL;
const databaseUrl = postgresUrl ?? `file:${path.join(temp, "test.db")}`;
const orgA = "org_invoice_a";
const orgB = "org_invoice_b";
let db: typeof import("../src/db/prisma.js");
let server: Server;
let origin: string;
const payload = {
  gite_id: "gite-a",
  locataire_nom: "Client Exemple",
  locataire_adresse: "2 rue Client, 35000 Rennes",
  locataire_tel: "0102030405",
  locataire_email: "client@example.test",
  nb_adultes: 2,
  nb_enfants_2_17: 0,
  date_debut: "2027-03-01",
  date_fin: "2027-03-04",
  heure_arrivee: "17:00",
  heure_depart: "12:00",
  prix_par_nuit: 100,
  options: { menage: { enabled: true } },
  arrhes_montant: 60,
  arrhes_date_limite: "2027-02-01",
  caution_montant: 0,
  cheque_menage_montant: 0,
  clauses: { invoice_theme: "horizon" },
};
const request = async (
  url: string,
  method = "GET",
  body?: unknown,
  organizationId = orgA,
) => {
  const response = await fetch(origin + url, {
    method,
    headers: {
      "content-type": "application/json",
      "x-test-org": organizationId,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = response.headers
    .get("content-type")
    ?.includes("application/json");
  return {
    status: response.status,
    body: json ? await response.json() : null,
    bytes: json ? null : Buffer.from(await response.arrayBuffer()),
  };
};
const createDraft = async (
  overrides: Record<string, unknown> = {},
  organizationId = orgA,
) => {
  const prepared = await request(
    "/invoices/fiscal-preview",
    "POST",
    { ...payload, ...overrides },
    organizationId,
  );
  assert.equal(prepared.status, 200, JSON.stringify(prepared.body));
  const fiscal = prepared.body.fiscal_input;
  fiscal.buyer = {
    kind: "individual",
    address_line1: overrides.locataire_adresse === "" ? "" : "2 rue Client",
    address_line2: "",
    postal_code: "35000",
    city: "Rennes",
    country_code: "FR",
    siren: "",
    vat_number: "",
  };
  fiscal.lines = fiscal.lines.map((line: Record<string, unknown>) => ({
    ...line,
    vat_category: "E",
    vat_rate: 0,
    exemption_reason: "TVA non applicable, article 293 B du CGI",
  }));
  fiscal.reviewed = true;
  fiscal.tourist_tax_reviewed = true;
  fiscal.paid_amount = 60;
  fiscal.payment_terms = "Solde avant l’arrivée";
  const result = await request(
    "/invoices",
    "POST",
    { ...payload, fiscal_input: fiscal, ...overrides },
    organizationId,
  );
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body;
};

before(async () => {
  process.env.DATABASE_URL = databaseUrl;
  process.env.DATABASE_URL_SQLITE = databaseUrl;
  if (postgresUrl) process.env.DATABASE_URL_POSTGRES = postgresUrl;
  process.env.DATA_DIR = path.join(temp, "data");
  process.env.SKIP_PDF_GENERATION = "1";
  process.env.NODE_ENV = "test";
  if (!postgresUrl) fs.writeFileSync(path.join(temp, "test.db"), "");
  const migrate = spawnSync(
    process.execPath,
    [
      "scripts/prisma.mjs",
      "migrate",
      "deploy",
      ...(postgresUrl ? ["--schema", "prisma/postgres/schema.prisma"] : []),
    ],
    { cwd: serverRoot, env: process.env, encoding: "utf8" },
  );
  assert.equal(migrate.status, 0, migrate.stdout + migrate.stderr);
  db = await import("../src/db/prisma.js");
  await db.systemPrisma.organization.createMany({
    data: [
      { id: orgA, name: "Compte A", slug: "invoice-test-a" },
      { id: orgB, name: "Compte B", slug: "invoice-test-b" },
    ],
  });
  for (const [organizationId, suffix] of [
    [orgA, "a"],
    [orgB, "b"],
  ]) {
    const tenant = db.getTenantPrisma(organizationId);
    await tenant.fiscalEntity.create({
      data: {
        id: `entity-${suffix}`,
        legal_name: `Entreprise ${suffix}`,
        siren: "732829320",
        vat_regime: "franchise_en_base",
        address_line1: "1 rue Exemple",
        postal_code: "35000",
        city: "Rennes",
      },
    });
    await tenant.fiscalEstablishment.create({
      data: {
        id: `establishment-${suffix}`,
        name: "Siège",
        siret: "73282932000074",
        fiscal_entity_id: `entity-${suffix}`,
      },
    });
    await tenant.gite.create({
      data: {
        id: `gite-${suffix}`,
        nom: `Gîte ${suffix}`,
        prefixe_contrat: "EX",
        adresse_ligne1: "1 rue Exemple",
        capacite_max: 4,
        nb_adultes_max: 4,
        proprietaires_noms: "Propriétaire historique",
        proprietaires_adresse: "Ancienne adresse",
        telephones: "[]",
        iban: "FR761234",
        titulaire: "Compte Exemple",
        taxe_sejour_par_personne_par_nuit: 1,
        options_menage_forfait: 30,
        fiscal_establishment_id: `establishment-${suffix}`,
      },
    });
  }
  const { runWithOrganization } =
    await import("../src/modules/organizations/context.js");
  const { default: invoices } = await import("../src/routes/invoices.js");
  const { default: reservationPayments } = await import("../src/routes/reservationPayments.js");
  const { default: fiscalEntities } =
    await import("../src/modules/fiscal/routes.js");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) =>
    runWithOrganization(
      {
        organizationId: String(req.headers["x-test-org"] || orgA),
        source: "test",
      },
      next,
    ),
  );
  app.use("/invoices", invoices);
  app.use("/reservations/:id/payments", reservationPayments);
  app.use("/fiscal-entities", fiscalEntities);
  app.use(((error, _req, res, _next) =>
    res
      .status(error.name === "ZodError" ? 400 : (error.status ?? error.statusCode ?? 500))
      .json({ error: error.message })) as express.ErrorRequestHandler);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  if (db) await db.systemPrisma.$disconnect();
  fs.rmSync(temp, { recursive: true, force: true });
});

test("un brouillon ne consomme aucun numéro et ne peut pas être envoyé avant validation", async () => {
  const invoice = await createDraft();
  assert.equal(invoice.lifecycle_status, "draft");
  assert.match(invoice.numero_facture, /^BROUILLON-/);
  assert.equal(await db.systemPrisma.factureCounter.count(), 0);
  assert.equal(await db.systemPrisma.invoiceSequence.count(), 0);
  assert.equal(
    (await request(`/invoices/${invoice.id}/send-email`, "POST", {})).status,
    409,
  );
  assert.equal(
    (await request(`/invoices/${invoice.id}`, "DELETE")).status,
    204,
  );
  assert.equal(await db.systemPrisma.invoiceSequence.count(), 0);
});

test("une entreprise sandbox sans SIREN/SIRET ne peut pas émettre de facture française", async () => {
  const entity = await db.systemPrisma.fiscalEntity.create({
    data: {
      organization_id: orgA,
      legal_name: "Entreprise fictive sans identité légale",
      vat_regime: "franchise_en_base",
      address_line1: "1 rue fictive",
      postal_code: "12100",
      city: "Millau",
    },
  });
  const establishment = await db.systemPrisma.fiscalEstablishment.create({
    data: {
      organization_id: orgA,
      fiscal_entity_id: entity.id,
      name: "Établissement fictif",
    },
  });
  await db.systemPrisma.gite.update({
    where: { id: "gite-a" },
    data: { fiscal_establishment_id: establishment.id },
  });
  try {
    const draft = await createDraft();
    const beforeSequences = await db.systemPrisma.invoiceSequence.count();
    const result = await request(`/invoices/${draft.id}/issue`, "POST", {
      revision: draft.revision,
    });
    assert.equal(result.status, 409);
    assert.match(result.body.error, /SIREN/);
    assert.match(result.body.error, /SIRET/);
    const stored = await db.systemPrisma.facture.findUniqueOrThrow({
      where: { id: draft.id },
    });
    assert.equal(stored.lifecycle_status, "draft");
    assert.equal(stored.immutable_snapshot, null);
    assert.equal(
      await db.systemPrisma.invoiceSequence.count(),
      beforeSequences,
    );
    await request(`/invoices/${draft.id}`, "DELETE");
  } finally {
    await db.systemPrisma.gite.update({
      where: { id: "gite-a" },
      data: { fiscal_establishment_id: "establishment-a" },
    });
  }
});

test("la validation fige l’émetteur, les montants et les octets PDF ; les retry sont idempotents", async () => {
  let invoice = await createDraft();
  const saved = await request(`/invoices/${invoice.id}`, "PUT", {
    ...payload,
    revision: invoice.revision,
    fiscal_input: invoice.fiscal_input,
    locataire_nom: "Client modifié",
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(
    (
      await request(`/invoices/${invoice.id}/issue`, "POST", {
        revision: invoice.revision,
      })
    ).status,
    409,
  );
  invoice = saved.body;
  await db.systemPrisma.gite.update({
    where: { id: "gite-a" },
    data: {
      options_menage_forfait: 999,
      ical_export_token: "never-in-snapshot",
    },
  });
  const issued = await request(`/invoices/${invoice.id}/issue`, "POST", {
    revision: invoice.revision,
  });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const year = new Intl.DateTimeFormat("fr", {
    timeZone: "Europe/Paris",
    year: "numeric",
  }).format(new Date());
  assert.equal(issued.body.numero_facture, `F-${year}-732829320-000001`);
  assert.equal(issued.body.lifecycle_status, "issued");
  assert.equal(
    (
      await request(
        "/fiscal-entities/entity-a/establishments/establishment-a",
        "PUT",
        { name: "Changement interdit", siret: "" },
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await request("/fiscal-entities/entity-a", "PUT", {
        legal_name: "Changement interdit",
        siren: "123456789",
      })
    ).status,
    409,
  );
  assert.equal(issued.body.solde_montant, 270);
  const row = await db.systemPrisma.facture.findUniqueOrThrow({
    where: { id: invoice.id },
  });
  const archive = JSON.parse(row.immutable_snapshot!);
  assert.equal(archive.calculation.totals.totalGlobal, 330);
  assert.equal(archive.invoice.clauses.invoice_theme, "horizon");
  assert.equal(archive.issuer.entity.legal_name, "Entreprise a");
  assert.equal(archive.structured_invoice.en_invoice_candidate.type_code, 380);
  assert.equal(
    archive.structured_invoice.en_invoice_candidate.totals.total_with_vat,
    "330.00",
  );
  assert.equal(archive.structured_invoice.transport_ready, false);
  const structured = await request(`/invoices/${invoice.id}/structured`);
  assert.equal(structured.status, 200);
  assert.equal(row.immutable_snapshot!.includes("never-in-snapshot"), false);
  const pdf = await request(`/invoices/${invoice.id}/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(
    (
      await request(`/invoices/${invoice.id}`, "PUT", {
        ...payload,
        locataire_nom: "Interdit",
      })
    ).status,
    409,
  );
  assert.equal(
    (await request(`/invoices/${invoice.id}`, "DELETE")).status,
    409,
  );
  assert.equal(
    (await request(`/invoices/${invoice.id}/regenerate`, "POST")).status,
    409,
  );
  const { deleteGitePreservingInvoices } =
    await import("../src/modules/properties/deleteGite.js");
  const { runWithOrganization } =
    await import("../src/modules/organizations/context.js");
  await assert.rejects(
    () =>
      runWithOrganization({ organizationId: orgA, source: "test" }, () =>
        deleteGitePreservingInvoices("gite-a"),
      ),
    { status: 409 },
  );
  const again = await request(`/invoices/${invoice.id}/issue`, "POST", {
    revision: 0,
  });
  assert.equal(again.body.numero_facture, issued.body.numero_facture);
  await db.systemPrisma.fiscalEntity.update({
    where: { id: "entity-a" },
    data: { legal_name: "Nouveau nom" },
  });
  assert.equal(
    (await request(`/invoices/${invoice.id}`)).body.issuer.legal_name,
    "Entreprise a",
  );
  assert.equal(
    (
      await request(`/invoices/${invoice.id}/payment`, "PATCH", {
        statut_paiement: "reglee",
      })
    ).status,
    200,
  );
  assert.deepEqual(
    (await request(`/invoices/${invoice.id}/pdf`)).bytes,
    pdf.bytes,
  );
  assert.equal(
    (
      await db.systemPrisma.facture.findUniqueOrThrow({
        where: { id: invoice.id },
      })
    ).pdf_sha256,
    row.pdf_sha256,
  );
  assert.equal(
    (
      await db.systemPrisma.invoiceSequence.findFirstOrThrow({
        where: { organization_id: orgA },
      })
    ).last_number,
    1,
  );
  const originalBytes = fs.readFileSync(path.resolve(row.pdf_path));
  fs.writeFileSync(path.resolve(row.pdf_path), "tampered");
  assert.equal((await request(`/invoices/${invoice.id}/pdf`)).status, 409);
  fs.writeFileSync(path.resolve(row.pdf_path), originalBytes);
  fs.renameSync(
    path.resolve(row.pdf_path),
    path.resolve(row.pdf_path) + ".backup",
  );
  assert.equal((await request(`/invoices/${invoice.id}/pdf`)).status, 409);
  fs.renameSync(
    path.resolve(row.pdf_path) + ".backup",
    path.resolve(row.pdf_path),
  );
});

test("un avoir intégral conserve la source et utilise l’émetteur et les montants figés", async () => {
  const original = await db.systemPrisma.facture.findFirstOrThrow({
    where: { organization_id: orgA, lifecycle_status: "issued" },
  });
  const credit = await request(`/invoices/${original.id}/credit-note`, "POST", {
    reason: "Annulation du séjour",
  });
  assert.equal(credit.status, 201, JSON.stringify(credit.body));
  assert.equal(credit.body.solde_montant, -330);
  assert.equal(credit.body.document_kind, "credit_note");
  assert.equal(credit.body.lifecycle_status, "draft");
  assert.equal(credit.body.clauses.invoice_theme, "horizon");
  const duplicate = await request(
    `/invoices/${original.id}/credit-note`,
    "POST",
    { reason: "Nouvelle tentative" },
  );
  assert.equal(duplicate.body.id, credit.body.id);
  assert.equal(
    (await request(`/invoices/${credit.body.id}`, "PUT", payload)).status,
    409,
  );
  const issued = await request(`/invoices/${credit.body.id}/issue`, "POST", {
    revision: 0,
  });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.match(issued.body.numero_facture, /000002$/);
  assert.equal(issued.body.issuer.legal_name, "Entreprise a");
  const structured = await request(`/invoices/${credit.body.id}/structured`);
  assert.equal(structured.body.en_invoice_candidate.type_code, 381);
  assert.equal(
    structured.body.en_invoice_candidate.totals.total_with_vat,
    "330.00",
  );
  assert.equal(structured.body.en_invoice_candidate.totals.paid_amount, "0.00");
  assert.equal(
    structured.body.en_invoice_candidate.preceding_invoice_references[0]
      .reference,
    original.numero_facture,
  );
  assert.equal(
    (await request(`/invoices/${original.id}`)).body.credit_notes[0].id,
    credit.body.id,
  );
  assert.equal(
    (
      await request(`/invoices/${credit.body.id}/credit-note`, "POST", {
        reason: "Double annulation",
      })
    ).status,
    409,
  );
  assert.equal(
    Number(
      (
        await db.systemPrisma.facture.findUniqueOrThrow({
          where: { id: original.id },
        })
      ).solde_montant,
    ),
    Number(original.solde_montant),
  );
});

test("un échec PDF ne consomme pas de numéro et les comptes restent isolés", async () => {
  const invoice = await createDraft({ gite_id: "gite-b" }, orgB);
  const year = new Intl.DateTimeFormat("fr", {
    timeZone: "Europe/Paris",
    year: "numeric",
  }).format(new Date());
  const obstruction = path.join(
    temp,
    "data",
    "organizations",
    orgB,
    "invoices",
    "issued",
    year,
  );
  fs.mkdirSync(path.dirname(obstruction), { recursive: true });
  fs.writeFileSync(obstruction, "not-a-directory");
  assert.equal(
    (
      await request(
        `/invoices/${invoice.id}/issue`,
        "POST",
        { revision: 0 },
        orgB,
      )
    ).status,
    500,
  );
  assert.equal(
    await db.systemPrisma.invoiceSequence.count({
      where: { organization_id: orgB },
    }),
    0,
  );
  assert.equal(
    (await request(`/invoices/${invoice.id}`, "GET", undefined, orgB)).body
      .lifecycle_status,
    "draft",
  );
  fs.unlinkSync(obstruction);
  const issued = await request(
    `/invoices/${invoice.id}/issue`,
    "POST",
    { revision: 0 },
    orgB,
  );
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.match(issued.body.numero_facture, /000001$/);
  assert.equal((await request(`/invoices/${invoice.id}`)).status, 404);
  assert.equal(
    (await request(`/invoices/${invoice.id}/issue`, "POST", { revision: 0 }))
      .status,
    404,
  );
  assert.equal(
    (
      await request(`/invoices/${invoice.id}/credit-note`, "POST", {
        reason: "Accès croisé",
      })
    ).status,
    404,
  );
});

test("les validations concurrentes ne créent ni doublons ni trous dans la séquence", async () => {
  const invoice = await createDraft({ gite_id: "gite-b" }, orgB);
  const results = await Promise.all(
    Array.from({ length: 3 }, () =>
      request(`/invoices/${invoice.id}/issue`, "POST", { revision: 0 }, orgB),
    ),
  );
  assert.ok(
    results.some((result) => result.status === 200),
    JSON.stringify(results),
  );
  assert.ok(
    results.every((result) => [200, 409].includes(result.status)),
    JSON.stringify(results),
  );
  assert.equal(
    new Set(
      results
        .filter((result) => result.status === 200)
        .map((result) => result.body.numero_facture),
    ).size,
    1,
  );
  assert.equal(
    (
      await db.systemPrisma.invoiceSequence.findFirstOrThrow({
        where: { organization_id: orgB },
      })
    ).last_number,
    2,
  );
});

test("les contrôles d’émetteur et d’adresse client précèdent l’attribution d’un numéro", async () => {
  const invoice = await createDraft({ locataire_adresse: "" });
  const counterBefore = (
    await db.systemPrisma.invoiceSequence.findFirstOrThrow({
      where: { organization_id: orgA },
    })
  ).last_number;
  assert.equal(
    (await request(`/invoices/${invoice.id}/issue`, "POST", { revision: 0 }))
      .status,
    409,
  );
  await db.systemPrisma.gite.update({
    where: { id: "gite-a" },
    data: { fiscal_establishment_id: null },
  });
  const noIssuer = await createDraft();
  assert.equal(
    (await request(`/invoices/${noIssuer.id}/issue`, "POST", { revision: 0 }))
      .status,
    409,
  );
  await db.systemPrisma.gite.update({
    where: { id: "gite-a" },
    data: { fiscal_establishment_id: "establishment-a" },
  });
  assert.equal(
    (
      await db.systemPrisma.invoiceSequence.findFirstOrThrow({
        where: { organization_id: orgA },
      })
    ).last_number,
    counterBefore,
  );
});

test("le détail fiscal incomplet ou déséquilibré bloque avant le compteur et reste modifiable", async () => {
  const previous = await db.systemPrisma.invoiceSequence.findFirstOrThrow({
    where: { organization_id: orgA },
  });
  let draft = await createDraft({ fiscal_input: null });
  assert.equal(
    (await request(`/invoices/${draft.id}/issue`, "POST", { revision: 0 }))
      .status,
    409,
  );
  assert.equal((await request(`/invoices/${draft.id}/structured`)).status, 409);
  draft = await createDraft();
  for (const patch of [
    { reviewed: false },
    { tourist_tax_reviewed: false },
    { buyer: { ...draft.fiscal_input.buyer, kind: "business", siren: "" } },
    {
      lines: draft.fiscal_input.lines.map((line: Record<string, unknown>) => ({
        ...line,
        vat_category: "unknown",
        exemption_reason: "",
      })),
    },
    {
      lines: draft.fiscal_input.lines.map((line: Record<string, unknown>) => ({
        ...line,
        unit_price_ttc: Number(line.unit_price_ttc) + 0.01,
      })),
    },
  ]) {
    const changed = await request(`/invoices/${draft.id}`, "PUT", {
      ...payload,
      revision: draft.revision,
      fiscal_input: { ...draft.fiscal_input, ...patch },
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const rejected = await request(`/invoices/${draft.id}/issue`, "POST", {
      revision: changed.body.revision,
    });
    assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
    draft.revision = changed.body.revision;
  }
  assert.equal(
    (
      await db.systemPrisma.invoiceSequence.findFirstOrThrow({
        where: { organization_id: orgA },
      })
    ).last_number,
    previous.last_number,
  );
  const malformed = await request(`/invoices/${draft.id}`, "PUT", {
    ...payload,
    revision: draft.revision,
    fiscal_input: { ...draft.fiscal_input, payment_due_date: "2026-99-99" },
  });
  assert.equal(malformed.status, 400);
});

test("une mention B2B manquante bloque avant numérotation sans empêcher de sauver le brouillon", async () => {
  const draft = await createDraft();
  const fiscal = draft.fiscal_input;
  fiscal.operation_kind = "services";
  fiscal.paid_amount = 0;
  Object.assign(fiscal.buyer, { kind: "business", siren: "552100554" });
  fiscal.b2b_payment_mentions = {
    late_payment_penalties: "Pénalités fictives de recette.",
    recovery_fee: "",
    early_payment_discount: "Aucun escompte (recette).",
  };
  const saved = await request(`/invoices/${draft.id}`, "PUT", {
    ...payload,
    revision: draft.revision,
    fiscal_input: fiscal,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const beforeSequence = await db.systemPrisma.invoiceSequence.findMany();
  const before = await db.systemPrisma.facture.findUniqueOrThrow({
    where: { id: draft.id },
  });
  const issued = await request(`/invoices/${draft.id}/issue`, "POST", {
    revision: saved.body.revision,
  });
  assert.equal(issued.status, 409);
  assert.match(
    JSON.stringify(issued.body),
    /Indemnité forfaitaire de recouvrement/,
  );
  assert.deepEqual(
    await db.systemPrisma.invoiceSequence.findMany(),
    beforeSequence,
  );
  assert.deepEqual(
    await db.systemPrisma.facture.findUniqueOrThrow({
      where: { id: draft.id },
    }),
    before,
  );
});

test("le choix B2B est enregistré au brouillon et exigé avant numérotation sans être inventé", async () => {
  const draft = await createDraft();
  const fiscal = draft.fiscal_input;
  Object.assign(fiscal.buyer, { kind: "business", siren: "552100554" });
  fiscal.b2b_payment_mentions = {
    late_payment_penalties: "Pénalités de recette.",
    recovery_fee: "Indemnité de recette.",
    early_payment_discount: "Aucun escompte de recette.",
  };
  let revision = draft.revision;
  for (const [operation_kind, paid_amount] of [
    ["unknown", 0],
    ["services", 30],
  ] as const) {
    const saved = await request(`/invoices/${draft.id}`, "PUT", {
      ...payload,
      revision,
      fiscal_input: { ...fiscal, operation_kind, paid_amount },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    revision = saved.body.revision;
    assert.equal(saved.body.fiscal_input.operation_kind, operation_kind);
    const before = await db.systemPrisma.facture.findUniqueOrThrow({
      where: { id: draft.id },
    });
    const sequences = await db.systemPrisma.invoiceSequence.findMany();
    const rejected = await request(`/invoices/${draft.id}/issue`, "POST", {
      revision,
    });
    assert.equal(rejected.status, 409);
    assert.match(
      JSON.stringify(rejected.body),
      operation_kind === "unknown"
        ? /nature de l’opération/
        : /paiements partiels/,
    );
    assert.deepEqual(
      await db.systemPrisma.invoiceSequence.findMany(),
      sequences,
    );
    assert.deepEqual(
      await db.systemPrisma.facture.findUniqueOrThrow({
        where: { id: draft.id },
      }),
      before,
    );
  }
  const malformed = await request(`/invoices/${draft.id}`, "PUT", {
    ...payload,
    revision,
    fiscal_input: { ...fiscal, operation_kind: "S1", paid_amount: 0 },
  });
  assert.equal(malformed.status, 400);
});

test("TVA multi-taux, adresse structurée, encaissements explicites et export figé", async () => {
  await db.systemPrisma.fiscalEntity.update({
    where: { id: "entity-a" },
    data: { vat_regime: "reel_normal", vat_number: "FR01732829320" },
  });
  const draft = await createDraft();
  const fiscal = draft.fiscal_input;
  fiscal.lines = [
    {
      ...fiscal.lines[0],
      id: "stay",
      label: "Location",
      quantity: 1,
      unit: "C62",
      unit_price_ttc: 300,
      vat_category: "S",
      vat_rate: 10,
      exemption_reason: "",
    },
    {
      ...fiscal.lines[0],
      id: "clean",
      label: "Ménage",
      quantity: 1,
      unit: "C62",
      unit_price_ttc: 999,
      vat_category: "S",
      vat_rate: 20,
      exemption_reason: "",
    },
  ];
  fiscal.paid_amount = 0;
  fiscal.buyer = {
    ...fiscal.buyer,
    kind: "business",
    siren: "123456789",
    vat_number: "FR00123456789",
    address_line1: "Adresse fiscale différente",
  };
  fiscal.operation_kind = "services";
  fiscal.b2b_payment_mentions = {
    late_payment_penalties: "Pénalités convenues pour la recette.",
    recovery_fee: "Indemnité convenue pour la recette.",
    early_payment_discount: "Aucun escompte (recette).",
  };
  const saved = await request(`/invoices/${draft.id}`, "PUT", {
    ...payload,
    revision: draft.revision,
    fiscal_input: fiscal,
  });
  assert.equal(saved.status, 200);
  const issued = await request(`/invoices/${draft.id}/issue`, "POST", {
    revision: saved.body.revision,
  });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const exported = await request(`/invoices/${draft.id}/structured`);
  assert.equal(
    exported.body.en_invoice_candidate.totals.total_with_vat,
    "1299.00",
  );
  assert.equal(exported.body.en_invoice_candidate.totals.paid_amount, "0.00");
  assert.equal(
    exported.body.en_invoice_candidate.totals.amount_due_for_payment,
    "1299.00",
  );
  assert.equal(
    exported.body.en_invoice_candidate.buyer.postal_address.address_line1,
    "Adresse fiscale différente",
  );
  assert.equal(exported.body.en_invoice_candidate.vat_break_down.length, 2);
  assert.equal(exported.body.processing_rule_candidate, "B2B");
  assert.equal(exported.body.operation_kind, "services");
  assert.equal(
    exported.body.en_invoice_candidate.process_control.business_process_type,
    "S1",
  );
  assert.equal(
    (
      await request(`/invoices/${draft.id}`, "PUT", {
        ...payload,
        revision: issued.body.revision,
        fiscal_input: { ...fiscal, operation_kind: "goods" },
      })
    ).status,
    409,
  );
  assert.deepEqual(exported.body.en_invoice_candidate.notes, [
    {
      subject_code: "PMD",
      note: fiscal.b2b_payment_mentions.late_payment_penalties,
    },
    { subject_code: "PMT", note: fiscal.b2b_payment_mentions.recovery_fee },
    {
      subject_code: "AAB",
      note: fiscal.b2b_payment_mentions.early_payment_discount,
    },
  ]);
  assert.equal(
    (await request(`/invoices/${draft.id}/structured`, "GET", undefined, orgB))
      .status,
    404,
  );
  await db.systemPrisma.fiscalEntity.update({
    where: { id: "entity-a" },
    data: {
      vat_regime: "franchise_en_base",
      vat_number: null,
      legal_name: "Encore un nouveau nom",
    },
  });
  await request(`/invoices/${draft.id}/payment`, "PATCH", {
    statut_paiement: "reglee",
  });
  assert.deepEqual(
    (await request(`/invoices/${draft.id}/structured`)).body,
    exported.body,
  );
  const credit = await request(`/invoices/${draft.id}/credit-note`, "POST", {
    reason: "Annulation multi-taux",
  });
  const issuedCredit = await request(
    `/invoices/${credit.body.id}/issue`,
    "POST",
    { revision: 0 },
  );
  assert.equal(issuedCredit.status, 200, JSON.stringify(issuedCredit.body));
  const creditExport = await request(`/invoices/${credit.body.id}/structured`);
  assert.deepEqual(
    creditExport.body.en_invoice_candidate.vat_break_down,
    exported.body.en_invoice_candidate.vat_break_down,
  );
  assert.equal(creditExport.body.document_sign, -1);
  assert.equal(creditExport.body.operation_kind, "services");
  assert.equal(
    creditExport.body.en_invoice_candidate.process_control
      .business_process_type,
    "S1",
  );
  assert.deepEqual(
    creditExport.body.en_invoice_candidate.notes,
    exported.body.en_invoice_candidate.notes,
  );
});

test("un avoir d’ancienne facture B2B reste localement possible sans requalifier sa nature rétroactivement", async () => {
  const draft = await createDraft();
  const fiscal = draft.fiscal_input;
  Object.assign(fiscal.buyer, { kind: "business", siren: "552100554" });
  Object.assign(fiscal, {
    operation_kind: "goods",
    paid_amount: 0,
    b2b_payment_mentions: {
      late_payment_penalties: "Pénalités de recette.",
      recovery_fee: "Indemnité de recette.",
      early_payment_discount: "Aucun escompte de recette.",
    },
  });
  const saved = await request(`/invoices/${draft.id}`, "PUT", {
    ...payload,
    revision: draft.revision,
    fiscal_input: fiscal,
  });
  assert.equal(saved.status, 200);
  const issued = await request(`/invoices/${draft.id}/issue`, "POST", {
    revision: saved.body.revision,
  });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const current = await db.systemPrisma.facture.findUniqueOrThrow({
    where: { id: draft.id },
  });
  // Represent an actual pre-change immutable snapshot; never modify a user's issued document.
  const legacyFiscal = JSON.parse(current.fiscal_data!);
  const legacySnapshot = JSON.parse(current.immutable_snapshot!);
  delete legacyFiscal.operation_kind;
  delete legacySnapshot.invoice.fiscal.operation_kind;
  delete legacySnapshot.structured_invoice.operation_kind;
  delete legacySnapshot.structured_invoice.en_invoice_candidate.process_control;
  await db.systemPrisma.facture.update({
    where: { id: draft.id },
    data: {
      fiscal_data: JSON.stringify(legacyFiscal),
      immutable_snapshot: JSON.stringify(legacySnapshot),
    },
  });
  const before = await db.systemPrisma.facture.findUniqueOrThrow({
    where: { id: draft.id },
  });
  const credit = await request(`/invoices/${draft.id}/credit-note`, "POST", {
    reason: "Annulation de recette d’un ancien document",
  });
  assert.equal(credit.status, 201);
  assert.equal(credit.body.fiscal_input.operation_kind, "unknown");
  const issuedCredit = await request(
    `/invoices/${credit.body.id}/issue`,
    "POST",
    { revision: credit.body.revision },
  );
  assert.equal(issuedCredit.status, 200, JSON.stringify(issuedCredit.body));
  const structured = await request(`/invoices/${credit.body.id}/structured`);
  assert.equal(structured.body.operation_kind, "unknown");
  assert.equal(
    structured.body.en_invoice_candidate.process_control.business_process_type,
    undefined,
  );
  assert.deepEqual(
    await db.systemPrisma.facture.findUniqueOrThrow({
      where: { id: draft.id },
    }),
    before,
  );
});

test("les avoirs des factures émises avant le modèle fiscal restent possibles sans inventer de TVA", async () => {
  const draft = await createDraft();
  const legacyArchive = {
    version: 1,
    issuer: {
      entity: await db.systemPrisma.fiscalEntity.findUniqueOrThrow({
        where: { id: "entity-a" },
      }),
      establishment:
        await db.systemPrisma.fiscalEstablishment.findUniqueOrThrow({
          where: { id: "establishment-a" },
        }),
    },
    calculation: JSON.parse(
      (
        await db.systemPrisma.facture.findUniqueOrThrow({
          where: { id: draft.id },
        })
      ).calculation_snapshot!,
    ),
    invoice: { issued_at: new Date().toISOString() },
  };
  await db.systemPrisma.facture.update({
    where: { id: draft.id },
    data: {
      lifecycle_status: "issued",
      issued_at: new Date(),
      fiscal_data: null,
      immutable_snapshot: JSON.stringify(legacyArchive),
    },
  });
  const credit = await request(`/invoices/${draft.id}/credit-note`, "POST", {
    reason: "Source étape 2",
  });
  assert.equal(credit.status, 201, JSON.stringify(credit.body));
  assert.deepEqual(credit.body.fiscal_issues, []);
  const issued = await request(`/invoices/${credit.body.id}/issue`, "POST", {
    revision: 0,
  });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.equal(
    (await request(`/invoices/${credit.body.id}/structured`)).status,
    409,
  );
});

test("taxe de séjour dédiée : montants, TVA, PDF local, barème figé et avoir sans double collecte", async () => {
  const settings = {
    version: 1,
    classified: true,
    stars: 3,
    included: false,
    fixed_rate: 1.5,
    percentage: 4,
    cap: 4,
    additional_percentage: 0,
    accommodation_vat_rate: 0,
    authority: "Collectivité fictive",
    effective_from: "2026-01-01",
  };
  for (const [included, collector, expected, expectedService] of [
    [false, "host", 309, 300],
    [true, "host", 300, 291],
    [false, "platform", 300, 300],
    [true, "platform", 291, 291],
  ] as const) {
    const draft = await createDraft({
      options: {
        tourist_tax: {
          settings: { ...settings, included },
          collector,
          platform: collector === "platform" ? "Plateforme fictive" : "",
          infants: 0,
          exempt_adults: 0,
          exemption_reason: "",
        },
      },
    });
    assert.equal(draft.solde_montant + draft.arrhes_montant, expected);
    assert.equal(draft.fiscal_totals.net_cents, expectedService * 100);
    assert.equal(draft.fiscal_totals.vat_cents, 0);
    assert.equal(
      draft.fiscal_totals.tourist_tax_cents,
      collector === "host" ? 900 : 0,
    );
    assert.deepEqual(draft.fiscal_issues, []);
    const issued = await request(`/invoices/${draft.id}/issue`, "POST", {
      revision: draft.revision,
    });
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    assert.equal(issued.body.structured_available, collector !== "host");
    const before = await db
      .getTenantPrisma(orgA)
      .facture.findUniqueOrThrow({ where: { id: draft.id } });
    const archived = JSON.parse(String(before.immutable_snapshot));
    assert.equal(archived.calculation.totals.touristTaxes[0].amount, 9);
    assert.equal(Boolean(archived.structured_invoice), collector !== "host");
    if (collector === "host" && !included) {
      const credit = await request(
        `/invoices/${draft.id}/credit-note`,
        "POST",
        { reason: "Annulation du séjour et de la taxe" },
      );
      assert.equal(credit.status, 201, JSON.stringify(credit.body));
      assert.equal(credit.body.document_kind, "credit_note");
      assert.equal(Math.abs(credit.body.solde_montant), expected);
    }
  }
});

test("une taxe manquante ou un collecteur inconnu bloque la validation avant numérotation", async () => {
  const settings = {
    version: 1,
    classified: true,
    stars: 3,
    included: false,
    fixed_rate: 1.5,
    percentage: 4,
    cap: 4,
    additional_percentage: 0,
    accommodation_vat_rate: 0,
    authority: "Collectivité fictive",
    effective_from: "2026-01-01",
  };
  const draft = await createDraft({
    options: {
      tourist_tax: {
        settings,
        collector: "unknown",
        platform: "",
        infants: 0,
        exempt_adults: 0,
        exemption_reason: "",
      },
    },
  });
  const denied = await request(`/invoices/${draft.id}/issue`, "POST", {
    revision: draft.revision,
  });
  assert.equal(denied.status, 409);
  assert.match(denied.body.error, /qui collecte/);
  const unchanged = await request(`/invoices/${draft.id}`);
  assert.equal(unchanged.body.lifecycle_status, "draft");
});

test("une facture regroupée conserve la taxe et le mode d’inclusion propres à chaque réservation", async () => {
  const tenant = db.getTenantPrisma(orgA);
  const ids: string[] = [];
  for (const [index, included, total] of [
    [0, true, 200],
    [1, false, 300],
  ] as const) {
    const settings = {
      version: 1,
      classified: true,
      stars: 3,
      included,
      fixed_rate: 1.5,
      percentage: 4,
      cap: 4,
      additional_percentage: 0,
      accommodation_vat_rate: 0,
      authority: "Collectivité fictive",
      effective_from: "2026-01-01",
    };
    const record = await tenant.reservation.create({
      data: {
        gite_id: "gite-a",
        hote_nom: `Client taxe ${index}`,
        date_entree: new Date(`2028-04-${10 + index * 10}`),
        date_sortie: new Date(`2028-04-${12 + index * 10}`),
        nb_nuits: 2,
        nb_adultes: 2,
        prix_par_nuit: total / 2,
        prix_total: total,
        options: JSON.stringify({
          tourist_tax: {
            settings,
            collector: "host",
            platform: "",
            infants: 0,
            exempt_adults: 0,
            exemption_reason: "",
          },
        }),
      },
    });
    ids.push(record.id);
  }
  const draft = await createDraft({ reservation_ids: ids });
  assert.equal(draft.fiscal_totals.net_cents, 49400);
  assert.equal(draft.fiscal_totals.tourist_tax_cents, 1200);
  assert.equal(draft.fiscal_totals.gross_cents, 50600);
  assert.equal(draft.fiscal_input.tourist_taxes.length, 2);
  assert.deepEqual(draft.fiscal_issues, []);
  const issued = await request(`/invoices/${draft.id}/issue`, "POST", {
    revision: draft.revision,
  });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
});

test("un séjour est réparti au centime sans modifier sa réservation ni permettre une double facturation", async () => {
  const tenant = db.getTenantPrisma(orgA);
  const { encodeJsonField } = await import("../src/utils/jsonFields.js");
  const reservation = await tenant.reservation.create({
    data: {
      gite_id: "gite-a",
      hote_nom: "Hôte de la réservation",
      email: "hote@example.test",
      date_entree: new Date("2028-07-10"),
      date_sortie: new Date("2028-07-13"),
      nb_nuits: 3,
      nb_adultes: 4,
      prix_par_nuit: 100,
      prix_total: 300.01,
      frais_optionnels_montant: 30,
      options: encodeJsonField({
        menage: { enabled: true },
        tourist_tax: {
          settings: {
            version: 1, classified: true, stars: 3, included: false,
            fixed_rate: 1, percentage: 4, cap: 4, additional_percentage: 0,
            accommodation_vat_rate: 0, authority: "Collectivité fictive", effective_from: "2026-01-01",
          },
          collector: "host", platform: "", infants: 0, exempt_adults: 0, exemption_reason: "",
        },
      }),
    },
  });
  const endpoint = `/invoices/reservation/${reservation.id}/split`;
  assert.equal((await request(endpoint, "GET", undefined, orgB)).status, 404);
  const quote = await request(endpoint);
  assert.equal(quote.status, 200);
  assert.equal(quote.body.remainingTaxCents, 1200);
  const split = {
    requestId: "e57d6241-90fb-4b04-96f3-fba3ecbb5f49",
    totalCents: 34201,
    recipients: [8551, 8550, 8550, 8550].map((cents, index) => ({
      name: `Destinataire ${index + 1}`,
      cents,
      taxCents: 300,
    })),
  };
  assert.equal((await request(endpoint, "POST", { ...split, totalCents: 34200 })).status, 409);
  assert.deepEqual((await request(endpoint)).body.invoices, []);
  const created = await request(endpoint, "POST", split);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.remainingCents, 0);
  assert.equal(created.body.invoices.length, 4);
  assert.ok(created.body.invoices.every((invoice: { lifecycle: string; number: string | null }) =>
    invoice.lifecycle === "draft" && invoice.number === null));
  assert.deepEqual((await request(endpoint, "POST", split)).body, created.body);
  assert.equal((await request(endpoint, "POST", {
    ...split, requestId: "7af6966a-71cd-47ce-b04e-50d84ca6d045",
  })).status, 409);
  assert.equal((await request("/invoices", "POST", {
    ...payload, reservation_id: reservation.id, locataire_nom: "Ne doit pas écraser l’hôte",
  })).status, 409);

  const id = created.body.invoices.find((invoice: { name: string }) => invoice.name === "Destinataire 1").id;
  const draft = await request(`/invoices/${id}`);
  assert.equal(draft.body.split_stay, true);
  assert.equal(draft.body.fiscal_totals.gross_cents, 8551);
  assert.equal(draft.body.fiscal_totals.tourist_tax_cents, 300);
  const prepared = await request("/invoices/fiscal-preview", "POST", {
    ...payload, split_invoice_id: id,
  });
  assert.equal(prepared.status, 200);
  assert.equal(prepared.body.total_ttc, 85.51);
  const fiscal = prepared.body.fiscal_input;
  fiscal.buyer = { ...fiscal.buyer, kind: "individual", address_line1: "2 rue Exemple", postal_code: "35000", city: "Rennes", country_code: "FR" };
  fiscal.lines = fiscal.lines.map((line: Record<string, unknown>) => ({
    ...line, vat_category: "E", vat_rate: 0, exemption_reason: "TVA non applicable, article 293 B du CGI",
  }));
  fiscal.reviewed = true;
  fiscal.tourist_tax_reviewed = true;
  fiscal.paid_amount = 85.51;
  const updated = await request(`/invoices/${id}`, "PUT", {
    ...payload, locataire_nom: "Destinataire corrigé", fiscal_input: fiscal, revision: draft.body.revision,
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.solde_montant, 0);
  assert.equal(updated.body.statut_paiement, "reglee");
  assert.equal(updated.body.reservation_id, reservation.id);
  assert.equal(updated.body.date_debut, reservation.date_entree.toISOString());
  assert.deepEqual(updated.body.fiscal_issues, []);
  assert.equal((await request(`/invoices/${id}/pdf`)).status, 200);
  const issued = await request(`/invoices/${id}/issue`, "POST", { revision: updated.body.revision });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.equal(issued.body.lifecycle_status, "issued");
  assert.equal(issued.body.fiscal_totals.gross_cents, 8551);

  const removedId = created.body.invoices.find((invoice: { name: string }) => invoice.name === "Destinataire 4").id;
  assert.equal((await request(`/invoices/${removedId}`, "DELETE")).status, 204);
  const reopened = await request(endpoint);
  assert.equal(reopened.body.remainingCents, 8550);
  assert.equal(reopened.body.remainingTaxCents, 300);
  const completed = await request(endpoint, "POST", {
    ...split, requestId: "5a038a48-30f7-4405-b876-838005c4032d", recipients: [
      { name: "Destinataire de remplacement", cents: 8550, taxCents: 300 },
    ],
  });
  assert.equal(completed.status, 201, JSON.stringify(completed.body));
  assert.equal(completed.body.invoices.length, 4);
  assert.equal(completed.body.remainingCents, 0);
  assert.deepEqual(await tenant.reservation.findUnique({ where: { id: reservation.id } }), reservation);

  const ledgerUrl = `/reservations/${reservation.id}/payments`;
  const historicalUrl = `/invoices/${id}/payment`;
  const payment = {
    statut_paiement: "reglee",
    payment: { method: "Virement", paid_on: "2028-07-10" },
  };
  assert.equal((await request(historicalUrl, "PATCH", payment, orgB)).status, 404);
  assert.equal((await request(historicalUrl, "PATCH", { statut_paiement: "reglee" })).status, 400);
  assert.equal((await request(historicalUrl, "PATCH", {
    ...payment, payment: { ...payment.payment, paid_on: "2028-02-30" },
  })).status, 400);
  assert.equal((await request(ledgerUrl)).body.received, 0);

  // A historical paid flag can be reconciled explicitly, even if the PDF shows zero due.
  const reconciled = await request(historicalUrl, "PATCH", payment);
  assert.equal(reconciled.status, 200, JSON.stringify(reconciled.body));
  const firstPayment = reconciled.body.reservation_payment;
  assert.equal(firstPayment.amount_cents, 8551);
  assert.equal(firstPayment.method, "Virement");
  assert.equal(firstPayment.paid_on, "2028-07-10T12:00:00.000Z");
  assert.equal((await request(historicalUrl, "PATCH", payment)).body.reservation_payment.id, firstPayment.id);
  assert.equal((await request(historicalUrl, "PATCH", {
    ...payment, payment: { ...payment.payment, method: "Espèces" },
  })).status, 409);
  assert.equal((await request(ledgerUrl)).body.remaining, 256.5);

  const secondId = created.body.invoices.find((invoice: { name: string }) => invoice.name === "Destinataire 2").id;
  const secondUrl = `/invoices/${secondId}/payment`;
  assert.equal((await request(secondUrl, "PATCH", payment)).status, 409);
  const secondDraft = await request(`/invoices/${secondId}`);
  const secondPrepared = await request("/invoices/fiscal-preview", "POST", {
    ...payload, split_invoice_id: secondId,
  });
  const secondFiscal = {
    ...secondPrepared.body.fiscal_input,
    buyer: fiscal.buyer,
    lines: secondPrepared.body.fiscal_input.lines.map((line: Record<string, unknown>) => ({
      ...line,
      vat_category: "E",
      vat_rate: 0,
      exemption_reason: "TVA non applicable, article 293 B du CGI",
    })),
    reviewed: true,
    tourist_tax_reviewed: true,
    paid_amount: 10,
    payment_terms: "Solde à l’arrivée",
  };
  const secondUpdated = await request(`/invoices/${secondId}`, "PUT", {
    ...payload, fiscal_input: secondFiscal, revision: secondDraft.body.revision,
  });
  assert.equal(secondUpdated.status, 200, JSON.stringify(secondUpdated.body));
  const secondIssued = await request(`/invoices/${secondId}/issue`, "POST", {
    revision: secondUpdated.body.revision,
  });
  assert.equal(secondIssued.status, 200, JSON.stringify(secondIssued.body));
  const deposit = await request(ledgerUrl, "POST", {
    id: "79b8a9ba-16dc-4cab-90a5-ecfb1226dfcd", amount: 10, method: "Chèque",
    purpose: "deposit", paid_on: "2028-07-09",
  });
  assert.equal(deposit.status, 201, JSON.stringify(deposit.body));
  const secondPayment = { ...payment, payment: { ...payment.payment, method: "Carte" } };
  const attempts = await Promise.all([
    request(secondUrl, "PATCH", secondPayment),
    request(secondUrl, "PATCH", secondPayment),
  ]);
  assert.ok(attempts.some((result) => result.status === 200), JSON.stringify(attempts));
  assert.ok(attempts.every((result) => [200, 409].includes(result.status)), JSON.stringify(attempts));
  const settled = await request(secondUrl, "PATCH", secondPayment);
  assert.equal(settled.status, 200);
  assert.equal(settled.body.statut_paiement, "reglee");
  assert.equal(settled.body.reservation_payment.amount_cents, 7550);
  assert.equal((await request(ledgerUrl)).body.remaining, 171);

  assert.equal((await request(`${ledgerUrl}/${firstPayment.id}/void`, "POST")).status, 409);
  assert.equal((await request(historicalUrl, "PATCH", { statut_paiement: "non_reglee" })).status, 409);
  const undone = await request(historicalUrl, "PATCH", {
    statut_paiement: "non_reglee",
    expected_payment_id: firstPayment.id,
  });
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(undone.body.statut_paiement, "non_reglee");
  assert.equal(undone.body.reservation_payment, null);
  const afterUndo = (await request(ledgerUrl)).body;
  assert.equal(afterUndo.remaining, 256.51);
  assert.ok(afterUndo.entries.find((entry: { id: string }) => entry.id === firstPayment.id).voided_at);
  assert.ok(afterUndo.entries.find((entry: { id: string }) => entry.id === settled.body.reservation_payment.id).voided_at === null);
  const reapplied = await request(historicalUrl, "PATCH", payment);
  assert.equal(reapplied.status, 200, JSON.stringify(reapplied.body));
  assert.notEqual(reapplied.body.reservation_payment.id, firstPayment.id);
  assert.equal((await request(ledgerUrl)).body.remaining, 171);
});
