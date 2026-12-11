import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { PrismaClient as SqliteClient } from "../generated/sqlite-client/index.js";
import { PrismaClient as PostgresClient, Prisma as PostgresPrisma } from "../generated/postgres-client/index.js";

const args = process.argv.slice(2);

const hasFlag = (name: string) => args.includes(`--${name}`);
const getArgValue = (name: string, fallback?: string) => {
  const prefix = `--${name}=`;
  const match = args.find((arg) => arg.startsWith(prefix));
  if (!match) return fallback;
  return match.slice(prefix.length);
};

if (hasFlag("help") || hasFlag("h")) {
  console.log(`Usage: tsx scripts/migrate-sqlite-to-postgres.ts [options]

Options:
  --from=sqlite          Source database (default: sqlite)
  --to=postgres          Target database (default: postgres)
  --from-url=URL         Override source URL
  --to-url=URL           Override target URL
  --wipe                 Delete target data before import
  --dry-run              Read-only, no writes
`);
  process.exit(0);
}

const from = getArgValue("from", "sqlite");
const to = getArgValue("to", "postgres");
const wipe = hasFlag("wipe");
const dryRun = hasFlag("dry-run") || hasFlag("dryrun");

const envPaths = [
  process.env.DOTENV_CONFIG_PATH,
  path.join(process.cwd(), ".env"),
  path.join(process.cwd(), "..", ".env"),
].filter(Boolean) as string[];

for (const envPath of envPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}

const resolveDatabaseUrl = (value: string | undefined) => {
  if (!value) return value;
  if (!value.startsWith("file:")) return value;
  if (value.startsWith("file:/")) return value;
  const rawPath = value.slice("file:".length);
  const absPath = path.resolve(process.cwd(), rawPath);
  return `file:${absPath}`;
};

const inferSqliteUrl = () => {
  if (process.env.DATABASE_URL_SQLITE) return process.env.DATABASE_URL_SQLITE;
  if (process.env.DATABASE_URL?.startsWith("file:")) return process.env.DATABASE_URL;
  return `file:${path.join(process.cwd(), "prisma", "dev.db")}`;
};

const inferPostgresUrl = () => {
  if (process.env.DATABASE_URL_POSTGRES) return process.env.DATABASE_URL_POSTGRES;
  if (process.env.DATABASE_URL && !process.env.DATABASE_URL.startsWith("file:")) {
    return process.env.DATABASE_URL;
  }
  return undefined;
};

const sqliteUrl = resolveDatabaseUrl(getArgValue("from-url") ?? inferSqliteUrl());
const postgresUrl = getArgValue("to-url") ?? inferPostgresUrl();

if (from !== "sqlite" || to !== "postgres") {
  console.error("Seul le mode --from=sqlite --to=postgres est supporte.");
  process.exit(1);
}

if (!sqliteUrl) {
  console.error("URL SQLite introuvable. Definissez DATABASE_URL_SQLITE ou DATABASE_URL.");
  process.exit(1);
}

if (!postgresUrl) {
  console.error("URL PostgreSQL introuvable. Definissez DATABASE_URL_POSTGRES ou DATABASE_URL.");
  process.exit(1);
}

const maskUrl = (url: string) => url.replace(/:\/\/([^:]+):[^@]+@/, "://$1:***@");

const parseJson = <T>(value: unknown, fallback: T): T => {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "string") return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

const parseNullableJson = (value: unknown) => {
  const parsed = parseJson<PostgresPrisma.InputJsonValue | null>(value, null);
  return parsed === null ? PostgresPrisma.DbNull : parsed;
};

const main = async () => {
  console.log("Migration SQLite -> PostgreSQL");
  console.log(`Source: ${maskUrl(sqliteUrl)}`);
  console.log(`Cible: ${maskUrl(postgresUrl)}`);
  console.log(`Mode: ${dryRun ? "dry-run" : wipe ? "wipe" : "upsert"}`);

  if (sqliteUrl.startsWith("file:")) {
    const sqlitePath = sqliteUrl.slice("file:".length);
    if (!fs.existsSync(sqlitePath)) {
      console.error(`Fichier SQLite introuvable: ${sqlitePath}`);
      console.error(
        "Astuce: utilisez --from-url=file:/chemin/vers/votre.db ou DATABASE_URL_SQLITE."
      );
      process.exit(1);
    }
  }

  const sqlite = new SqliteClient({
    datasources: { db: { url: sqliteUrl } },
  });
  const postgres = new PostgresClient({
    datasources: { db: { url: postgresUrl } },
  });

  try {
    const tableRows = await sqlite.$queryRawUnsafe<{ name: string }[]>(
      "SELECT name FROM sqlite_master WHERE type='table'"
    );
    const tableNames = new Set(tableRows.map((row) => row.name));
    const requiredTables = ["gites", "contrats", "contrat_counters"];
    const missingTables = requiredTables.filter((name) => !tableNames.has(name));
    if (missingTables.length > 0) {
      const found = [...tableNames].sort().join(", ") || "(aucune table)";
      console.error(
        `Tables SQLite manquantes: ${missingTables.join(", ")}.`
      );
      console.error(`Tables trouvees: ${found}`);
      console.error(
        "Verifiez que vous pointez vers le bon fichier SQLite (ou que les migrations SQLite ont ete executees)."
      );
      process.exit(1);
    }

    const [gestionnaires, gites, giteAvailabilityLinks, giteCompositions, counters, contrats, factures, factureCounters, placeholders, reservations, planningRelayPeriods, planningRelayWorkers, planningRelayAssignments, guestNightDeclarations, urssafDeclarations, fiscalEntities, fiscalEstablishments, invoiceSequences, superPdpConnections, recordedPayments, bookingRequests, bookingPayments, reservationPaymentLinks, financeReportStores, otaTransactions] =
      await Promise.all([
        tableNames.has("gestionnaires") ? sqlite.gestionnaire.findMany() : Promise.resolve([]),
        sqlite.gite.findMany(),
        tableNames.has("gite_availability_links") ? sqlite.giteAvailabilityLink.findMany() : Promise.resolve([]),
        tableNames.has("gite_compositions") ? sqlite.giteComposition.findMany() : Promise.resolve([]),
        sqlite.contratCounter.findMany(),
        sqlite.contrat.findMany(),
        tableNames.has("factures") ? sqlite.facture.findMany() : Promise.resolve([]),
        tableNames.has("facture_counters") ? sqlite.factureCounter.findMany() : Promise.resolve([]),
        tableNames.has("reservation_placeholders") ? sqlite.reservationPlaceholder.findMany() : Promise.resolve([]),
        tableNames.has("reservations") ? sqlite.reservation.findMany() : Promise.resolve([]),
        tableNames.has("planning_relay_periods") ? sqlite.planningRelayPeriod.findMany() : Promise.resolve([]),
        tableNames.has("planning_relay_workers") ? sqlite.planningRelayWorker.findMany() : Promise.resolve([]),
        tableNames.has("planning_relay_assignments") ? sqlite.planningRelayAssignment.findMany() : Promise.resolve([]),
        tableNames.has("guest_night_declarations") ? sqlite.guestNightDeclaration.findMany() : Promise.resolve([]),
        tableNames.has("urssaf_declarations") ? sqlite.urssafDeclaration.findMany() : Promise.resolve([]),
        tableNames.has("fiscal_entities") ? sqlite.fiscalEntity.findMany() : Promise.resolve([]),
        tableNames.has("fiscal_establishments") ? sqlite.fiscalEstablishment.findMany() : Promise.resolve([]),
        tableNames.has("invoice_sequences") ? sqlite.invoiceSequence.findMany() : Promise.resolve([]),
        tableNames.has("superpdp_connections") ? sqlite.superPdpConnection.findMany() : Promise.resolve([]),
        tableNames.has("reservation_recorded_payments") ? sqlite.reservationRecordedPayment.findMany() : Promise.resolve([]),
        tableNames.has("booking_requests") ? sqlite.bookingRequest.findMany() : Promise.resolve([]),
        tableNames.has("booking_payments") ? sqlite.bookingPayment.findMany() : Promise.resolve([]),
        tableNames.has("reservation_payment_links") ? sqlite.reservationPaymentLink.findMany() : Promise.resolve([]),
        tableNames.has("finance_report_stores") ? sqlite.financeReportStore.findMany() : Promise.resolve([]),
        tableNames.has("ota_transactions") ? sqlite.otaTransaction.findMany() : Promise.resolve([]),
      ]);

    console.log(`Gestionnaires: ${gestionnaires.length}`);
    console.log(`Entreprises fiscales: ${fiscalEntities.length}`);
    console.log(`Etablissements fiscaux: ${fiscalEstablishments.length}`);
    console.log(`Gites: ${gites.length}`);
    console.log(`Compteurs: ${counters.length}`);
    console.log(`Contrats: ${contrats.length}`);
    console.log(`Factures: ${factures.length}`);
    console.log(`Compteurs factures: ${factureCounters.length}`);
    console.log(`Placeholders reservations: ${placeholders.length}`);
    console.log(`Reservations: ${reservations.length}`);
    console.log(`Periodes planning relais: ${planningRelayPeriods.length}`);
    console.log(`Intervenants planning relais: ${planningRelayWorkers.length}`);
    console.log(`Affectations planning relais: ${planningRelayAssignments.length}`);
    console.log(`Declarations nuitees: ${guestNightDeclarations.length}`);
    console.log(`Declarations URSSAF: ${urssafDeclarations.length}`);

    if (dryRun) return;

    if (wipe) {
      console.log("Suppression des donnees cibles...");
      await postgres.$transaction([
        postgres.securityThrottle.deleteMany(),
        postgres.superPdpInboxEvent.deleteMany(),
        postgres.incomingInvoice.deleteMany(),
        postgres.superPdpInboxSync.deleteMany(),
        postgres.electronicInvoicePayment.deleteMany(),
        postgres.electronicInvoiceEvent.deleteMany(),
        postgres.electronicInvoiceTransmission.deleteMany(),
        postgres.superPdpOAuthState.deleteMany(),
        postgres.superPdpConnection.deleteMany(),
        postgres.planningRelayAssignment.deleteMany(),
        postgres.planningRelayWorker.deleteMany(),
        postgres.intervenantExpense.deleteMany(),
        postgres.otaTransaction.deleteMany(),
        postgres.reservationRecordedPayment.deleteMany(),
        postgres.financeReportStore.deleteMany(),
        postgres.bookingPayment.deleteMany(),
        postgres.reservationPaymentLink.deleteMany(),
        postgres.bookingRequest.deleteMany(),
        postgres.reservation.deleteMany(),
        postgres.reservationPlaceholder.deleteMany(),
        postgres.planningRelayPeriod.deleteMany(),
        postgres.guestNightDeclaration.deleteMany(),
        postgres.urssafDeclaration.deleteMany(),
        postgres.facture.deleteMany({ where: { document_kind: "credit_note" } }),
        postgres.facture.deleteMany(),
        postgres.factureCounter.deleteMany(),
        postgres.contrat.deleteMany(),
        postgres.contratCounter.deleteMany(),
        postgres.giteComposition.deleteMany(),
        postgres.gite.deleteMany(),
        postgres.fiscalEstablishment.deleteMany(),
        postgres.invoiceSequence.deleteMany(),
        postgres.fiscalEntity.deleteMany(),
        postgres.gestionnaire.deleteMany(),
      ]);
    }

    for (const gestionnaire of gestionnaires) {
      const { id, ...rest } = gestionnaire;
      await postgres.gestionnaire.upsert({
        where: { id },
        create: { id, ...rest },
        update: rest,
      });
    }

    for (const entity of fiscalEntities) {
      const { id, ...rest } = entity;
      await postgres.fiscalEntity.upsert({ where: { id }, create: { id, ...rest }, update: rest });
    }

    for (const establishment of fiscalEstablishments) {
      const { id, ...rest } = establishment;
      await postgres.fiscalEstablishment.upsert({ where: { id }, create: { id, ...rest }, update: rest });
    }

    // Never clone a live rotating grant into two active servers. No OAuth states/sessions are copied.
    // Keep ciphertext for explicit revocation; the same separately backed-up encryption key is required.
    for (const connection of superPdpConnections) {
      const { id, ...rest } = connection;
      const data = { ...rest, operation_id: null, operation_expires_at: null, generation: rest.generation + 1,
        ...(rest.encrypted_tokens ? { status: "reauthorization_required", last_error_code: "SUPERPDP_DATABASE_MOVED" } : {}) };
      await postgres.superPdpConnection.upsert({ where: { id }, create: { id, ...data }, update: data });
    }

    for (const gite of gites) {
      const { id, telephones, prix_nuit_liste, frais_gestion, public_translations, ...rest } = gite;
      const data = {
        id,
        public_translations: parseNullableJson(public_translations),
        telephones: parseJson(telephones, [] as string[]),
        prix_nuit_liste: parseNullableJson(prix_nuit_liste),
        frais_gestion: parseNullableJson(frais_gestion),
        ...rest,
      };

      const { id: _, ...update } = data;
      await postgres.gite.upsert({
        where: { id },
        create: data,
        update,
      });
    }

    if (giteAvailabilityLinks.length) {
      await postgres.giteAvailabilityLink.createMany({ data: giteAvailabilityLinks, skipDuplicates: true });
    }

    if (giteCompositions.length) {
      await postgres.giteComposition.createMany({ data: giteCompositions, skipDuplicates: true });
    }

    for (const counter of counters) {
      const { id, ...rest } = counter;
      await postgres.contratCounter.upsert({
        where: { id },
        create: { id, ...rest },
        update: rest,
      });
    }

    for (const counter of factureCounters) {
      const { id, ...rest } = counter;
      await postgres.factureCounter.upsert({
        where: { id },
        create: { id, ...rest },
        update: rest,
      });
    }

    for (const contrat of contrats) {
      const { id, options, clauses, ...rest } = contrat;
      const data = {
        id,
        options: parseJson(options, {}),
        clauses: parseJson(clauses, {}),
        ...rest,
      };
      const { id: _, ...update } = data;
      await postgres.contrat.upsert({
        where: { id },
        create: data,
        update,
      });
    }

    for (const sequence of invoiceSequences) {
      const { id, ...rest } = sequence;
      await postgres.invoiceSequence.upsert({ where: { id }, create: { id, ...rest }, update: rest });
    }

    // An original invoice must exist before its credit note's foreign key can be inserted.
    for (const facture of factures.sort((a, b) => Number(Boolean(a.credited_invoice_id)) - Number(Boolean(b.credited_invoice_id)))) {
      const { id, options, clauses, ...rest } = facture;
      const data = {
        id,
        options: parseJson(options, {}),
        clauses: parseJson(clauses, {}),
        ...rest,
      };
      const { id: _, ...update } = data;
      await postgres.facture.upsert({
        where: { id },
        create: data,
        update,
      });
    }

    if (tableNames.has("electronic_invoice_transmissions")) {
      for (const row of await sqlite.electronicInvoiceTransmission.findMany()) {
        const { id, ...rest } = row;
        const data = { ...rest, status: "paused_after_restore", operation_id: null, operation_expires_at: null, next_sync_at: null };
        await postgres.electronicInvoiceTransmission.upsert({ where: { id }, create: { id, ...data }, update: data });
      }
      for (const row of await sqlite.electronicInvoiceEvent.findMany()) {
        const { id, ...rest } = row;
        await postgres.electronicInvoiceEvent.upsert({ where: { id }, create: { id, ...rest }, update: {} });
      }
    }

    if (tableNames.has("electronic_invoice_payments")) {
      for (const row of await sqlite.electronicInvoicePayment.findMany()) {
        const { id, ...rest } = row;
        const data = { ...rest, status: "paused_after_restore", operation_id: null, operation_expires_at: null, last_error_code: "SUPERPDP_DATABASE_MOVED" };
        await postgres.electronicInvoicePayment.upsert({ where: { id }, create: { id, ...data }, update: data });
      }
    }
    for (const placeholder of placeholders) {
      const { id, ...rest } = placeholder;
      await postgres.reservationPlaceholder.upsert({
        where: { id },
        create: { id, ...rest },
        update: rest,
      });
    }

    for (const reservation of reservations) {
      const { id, options, ...rest } = reservation;
      const data = {
        id,
        options: parseJson(options, {}),
        ...rest,
      };
      const { id: _, ...update } = data;
      await postgres.reservation.upsert({
        where: { id },
        create: data,
        update,
      });
    }

    // Preserve the complete payment history when changing database engines.
    for (const request of bookingRequests) {
      const { id, options, pricing_snapshot, ...rest } = request;
      const data = { ...rest, options: parseJson(options, {}), pricing_snapshot: parseJson(pricing_snapshot, {}) };
      await postgres.bookingRequest.upsert({ where: { id }, create: { id, ...data }, update: data });
    }
    for (const link of reservationPaymentLinks) {
      const { id, ...data } = link;
      await postgres.reservationPaymentLink.upsert({ where: { id }, create: { id, ...data }, update: data });
    }
    for (const payment of bookingPayments) {
      const { id, ...data } = payment;
      await postgres.bookingPayment.upsert({ where: { id }, create: { id, ...data }, update: data });
    }
    for (const store of financeReportStores) {
      const { id, ...data } = store;
      await postgres.financeReportStore.upsert({ where: { id }, create: { id, ...data }, update: data });
    }

    for (const payment of recordedPayments) {
      const { id, ...data } = payment;
      await postgres.reservationRecordedPayment.upsert({ where: { id }, create: { id, ...data }, update: data });
    }

    for (const transaction of otaTransactions) {
      const { id, ...data } = transaction;
      await postgres.otaTransaction.upsert({ where: { id }, create: { id, ...data }, update: data });
    }

    for (const period of planningRelayPeriods) {
      const { id, gite_ids, sms_configs, ...rest } = period;
      const data = {
        id,
        gite_ids: parseJson(gite_ids, [] as string[]),
        sms_configs: parseJson(sms_configs, []),
        ...rest,
      };
      const { id: _, ...update } = data;
      await postgres.planningRelayPeriod.upsert({
        where: { id },
        create: data,
        update,
      });
    }

    for (const worker of planningRelayWorkers) {
      const { id, ...rest } = worker;
      await postgres.planningRelayWorker.upsert({
        where: { id },
        create: { id, ...rest },
        update: rest,
      });
    }

    for (const assignment of planningRelayAssignments) {
      const { id, ...rest } = assignment;
      await postgres.planningRelayAssignment.upsert({
        where: { id },
        create: { id, ...rest },
        update: rest,
      });
    }

    for (const declaration of urssafDeclarations) {
      const { id, ...rest } = declaration;
      await postgres.urssafDeclaration.upsert({
        where: { id },
        create: { id, ...rest },
        update: rest,
      });
    }

    for (const declaration of guestNightDeclarations) {
      const { id, ...rest } = declaration;
      await postgres.guestNightDeclaration.upsert({
        where: { id },
        create: { id, ...rest },
        update: rest,
      });
    }

    if (tableNames.has("superpdp_inbox_syncs")) {
      // Imported documentary links require their existing professional ledger targets.
      for (const expense of await sqlite.intervenantExpense.findMany()) {
        const { id, ...rest } = expense;
        await postgres.intervenantExpense.upsert({ where: { id }, create: { id, ...rest }, update: rest });
      }
      for (const sync of await sqlite.superPdpInboxSync.findMany()) {
        const { id, ...rest } = sync;
        const data = { ...rest, enabled: false, revision: rest.revision + 1, operation_id: null, operation_expires_at: null, next_sync_at: null, last_error_code: "SUPERPDP_DATABASE_MOVED" };
        await postgres.superPdpInboxSync.upsert({ where: { id }, create: { id, ...data }, update: data });
      }
      for (const invoice of await sqlite.incomingInvoice.findMany()) {
        const { id, ...rest } = invoice;
        await postgres.incomingInvoice.upsert({ where: { id }, create: { id, ...rest }, update: {} });
      }
      for (const event of await sqlite.superPdpInboxEvent.findMany()) {
        const { id, ...rest } = event;
        await postgres.superPdpInboxEvent.upsert({ where: { id }, create: { id, ...rest }, update: {} });
      }
    }
    console.log("Migration terminee.");
  } finally {
    await sqlite.$disconnect();
    await postgres.$disconnect();
  }
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
