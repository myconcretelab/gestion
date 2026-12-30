import { blockingGiteWhere, buildAvailabilityLinksByGite, giteAvailabilityLinkSelect, giteCompositionSelect } from "../services/giteAvailabilityLinks.js";
import { assertNoContractOption, lockBookingGite } from "../modules/bookingPayments/locking.js";
import reportAllocationRouter from "../modules/finance/reports/allocationRoutes.js";
import reservationPaymentsRouter from "./reservationPayments.js";
import reservationInterventionsRouter, { moveInterventionHoursToSegments } from "../modules/reservations/interventions.js";
import {
  buildCommentWithIcalToVerifyMarker,
  getBookingSource,
  getReservationListFilter,
  hasIcalToVerifyMarker,
  ICAL_TO_VERIFY_MARKER,
  OTA_OPTION_KEYS,
  RECENT_IMPORTED_RESERVATION_ORIGINS,
  RECENT_IMPORTED_RESERVATION_WINDOW_MS,
  stripIcalToVerifyMarker,
} from "@contrats/shared";
import { loadReservationPaymentTracking, setReservationBookingSource, hasRecordedPayments, moveRecordedPayments, assertReservationPaymentsDeletable } from "../modules/reservationPayments/ledger.js";
import { reservationPaymentsForIds } from "../modules/bookingPayments/contracts.js";
import { createTouristTaxStayForSource, applyTouristTaxCollection, parseTouristTaxSettings } from "@contrats/shared";
import { newReservationTouristTax, readTouristTaxCollectionSettings } from "../services/touristTaxCollection.js";
import { recordDeletedExportedDirectStays } from "../services/icalDeletedStays.js";
import { findIcalChangeDuplicateIds } from "../services/icalConflicts.js";
import { Router, type Request } from "express";
import crypto from "node:crypto";
import { addDays, format } from "date-fns";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma, { type TenantTransactionClient } from "../db/prisma.js";
import { getOrganizationId } from "../services/organizationContext.js";
import { env } from "../config/env.js";
import { getRemainingDueAmount, round2, toNumber } from "../utils/money.js";
import { fromJsonString, encodeJsonField } from "../utils/jsonFields.js";
import { type OptionsInput } from "../services/contractCalculator.js";
import {
  loadLiveReservationEnergySummaries,
  parseReservationEnergyTracking,
  startManualReservationEnergyTracking,
  summarizeReservationEnergyTracking,
} from "../services/smartlifeEnergyTracking.js";
import {
  getGiteMonthlyEnergySummaries,
  getEnabledMonthlyEnergyGiteIds,
  startSmartlifeCurrentMonthForGite,
} from "../services/smartlifeMonthlyEnergy.js";
import {
  buildDefaultSmartlifeAutomationConfig,
  hasSmartlifeCredentials,
  readSmartlifeAutomationConfig,
} from "../services/smartlifeSettings.js";
import {
  getAirbnbCalendarRefreshJobStatus,
  queueAirbnbCalendarRefresh,
  type AirbnbCalendarRefreshCreateResult,
} from "../services/airbnbCalendarRefresh.js";
import { readBookingSourceColors } from "../services/bookingChannels.js";
import { optionsSchema } from "./shared/rentalDocument.js";
import {
  buildReservationOriginData,
  getReservationOriginSystem,
  shouldExportReservationToIcal,
} from "../utils/reservationOrigin.js";
import { notifyGiteChecked } from "../services/ownerNotificationEvents.js";
import { getAuthenticatedAppUser } from "../services/serverAuth.js";
import { hasBusinessPermission } from "../services/accessControl.js";
import type { AppUserSummary } from "../services/appUsers.js";
import { verifyScopedApiToken } from "../services/apiTokens.js";
import { recordCleaningCheckIntervention, removeUnpaidCleaningCheckIntervention } from "../services/userInterventions.js";
import { sendSmtpMail } from "../services/mailer.js";
import { resolveEmailPresentation } from "../services/emailBranding.js";
import { renderEmailPresentation } from "../services/emailPresentation.js";

const router = Router();

const cleaningCheckOccurrenceSchema = z.enum(["arrival", "departure"]);
type CleaningCheckOccurrence = z.infer<typeof cleaningCheckOccurrenceSchema>;
type CleaningCheckField = "arrival_cleaning_checked_at" | "departure_cleaning_checked_at";
type CleaningCheckActorField = "arrival_cleaning_checked_by_user_id" | "departure_cleaning_checked_by_user_id";
type CleaningCheckReservation = {
  id: string;
  gite_id: string | null;
  date_entree: Date;
  date_sortie: Date;
  arrival_cleaning_checked_at: Date | null;
  departure_cleaning_checked_at: Date | null;
  arrival_cleaning_checked_by_user_id: string | null;
  departure_cleaning_checked_by_user_id: string | null;
  gite: { nom: string; email: string | null } | null;
};

const cleaningCheckSelect = {
  id: true,
  gite_id: true,
  date_entree: true,
  date_sortie: true,
  arrival_cleaning_checked_at: true,
  departure_cleaning_checked_at: true,
  arrival_cleaning_checked_by_user_id: true,
  departure_cleaning_checked_by_user_id: true,
  gite: { select: { nom: true, email: true } },
} as const;

const getUtcDayRange = (value: Date) => {
  const start = new Date(value);
  start.setUTCHours(0, 0, 0, 0);
  return { start, end: addDays(start, 1) };
};

const findRotationCounterpart = async (reservation: CleaningCheckReservation, occurrence: CleaningCheckOccurrence) => {
  if (!reservation.gite_id) return null;
  const occurrenceDate = occurrence === "arrival" ? reservation.date_entree : reservation.date_sortie;
  const { start, end } = getUtcDayRange(occurrenceDate);
  return prisma.reservation.findFirst({
    where: {
      id: { not: reservation.id },
      gite_id: reservation.gite_id,
      ...(occurrence === "arrival"
        ? { date_sortie: { gte: start, lt: end } }
        : { date_entree: { gte: start, lt: end } }),
    },
    select: cleaningCheckSelect,
    orderBy: { createdAt: "asc" },
  });
};

const getCleaningCheckScope = async (id: string, occurrence: CleaningCheckOccurrence) => {
  const reservation = await prisma.reservation.findUnique({ where: { id }, select: cleaningCheckSelect });
  if (!reservation) return null;
  const counterpart = await findRotationCounterpart(reservation, occurrence);
  const primaryField: CleaningCheckField = occurrence === "arrival"
    ? "arrival_cleaning_checked_at"
    : "departure_cleaning_checked_at";
  if (!counterpart) {
    return {
      reservation,
      counterpart: null,
      canonical: { id: reservation.id, field: primaryField },
      secondary: null,
    };
  }
  return occurrence === "arrival"
    ? {
        reservation,
        counterpart,
        canonical: { id: counterpart.id, field: "departure_cleaning_checked_at" as const },
        secondary: { id: reservation.id, field: "arrival_cleaning_checked_at" as const },
      }
    : {
        reservation,
        counterpart,
        canonical: { id: reservation.id, field: "departure_cleaning_checked_at" as const },
        secondary: { id: counterpart.id, field: "arrival_cleaning_checked_at" as const },
      };
};

const getSharedCleaningCheckValue = (scope: NonNullable<Awaited<ReturnType<typeof getCleaningCheckScope>>>) => {
  const valueFor = (target: { id: string; field: CleaningCheckField } | null) => {
    if (!target) return null;
    const row = target.id === scope.reservation.id ? scope.reservation : scope.counterpart;
    return row?.[target.field] ?? null;
  };
  const values = [valueFor(scope.canonical), valueFor(scope.secondary)]
    .filter((value): value is Date => Boolean(value));
  return values.sort((left, right) => right.getTime() - left.getTime())[0] ?? null;
};

const readCleaningCheckField = async (target: { id: string; field: CleaningCheckField }) => {
  const row = await prisma.reservation.findUnique({
    where: { id: target.id },
    select: { arrival_cleaning_checked_at: true, departure_cleaning_checked_at: true },
  });
  return row?.[target.field] ?? null;
};

const actorFieldFor = (field: CleaningCheckField): CleaningCheckActorField =>
  field === "arrival_cleaning_checked_at"
    ? "arrival_cleaning_checked_by_user_id"
    : "departure_cleaning_checked_by_user_id";

const getSharedCleaningActorId = (scope: NonNullable<Awaited<ReturnType<typeof getCleaningCheckScope>>>) => {
  for (const target of [scope.canonical, scope.secondary]) {
    if (!target) continue;
    const row = target.id === scope.reservation.id ? scope.reservation : scope.counterpart;
    const actorId = row?.[actorFieldFor(target.field)] ?? null;
    if (actorId) return actorId;
  }
  return null;
};

const loadCleaningActor = async (userId: string | null) => userId
  ? prisma.appUser.findUnique({ where: { id: userId }, select: { id: true, display_name: true } })
  : null;

router.get("/:id/cleaning-check", async (req, res, next) => {
  try {
    const occurrence = cleaningCheckOccurrenceSchema.default("arrival").parse(req.query.occurrence);
    const scope = await getCleaningCheckScope(req.params.id, occurrence);
    if (!scope) return res.status(404).json({ error: "Réservation introuvable." });
    const actor = await loadCleaningActor(getSharedCleaningActorId(scope));
    res.json({
      occurrence,
      cleaning_checked_at: getSharedCleaningCheckValue(scope),
      shared_with_rotation: Boolean(scope.counterpart),
      cleaning_checked_by: actor ? { id: actor.id, displayName: actor.display_name } : null,
    });
  } catch (error) { next(error); }
});

router.put("/:id/cleaning-check", async (req, res, next) => {
  try {
    const currentUser = req.headers ? await getAuthenticatedAppUser(req) : null;
    const { checked, occurrence } = z.object({
      checked: z.boolean(),
      occurrence: cleaningCheckOccurrenceSchema.default("arrival"),
    }).parse(req.body);
    const scope = await getCleaningCheckScope(req.params.id, occurrence);
    if (!scope) return res.status(404).json({ error: "Réservation introuvable." });
    const previousCheckedAt = getSharedCleaningCheckValue(scope);
    const requestedCheckedAt = checked ? previousCheckedAt ?? new Date() : null;
    // The departure side is the canonical lock during a rotation. This prevents
    // duplicate notifications when both drawers are toggled at the same time.
    const changed = await prisma.reservation.updateMany({
      where: { id: scope.canonical.id, [scope.canonical.field]: checked ? null : { not: null } },
      data: {
        [scope.canonical.field]: requestedCheckedAt,
        [actorFieldFor(scope.canonical.field)]: checked ? currentUser?.id ?? null : null,
      },
    });
    const canonicalCheckedAt = await readCleaningCheckField(scope.canonical);
    if (scope.secondary) {
      await prisma.reservation.updateMany({
        where: { id: scope.secondary.id },
        data: {
          [scope.secondary.field]: canonicalCheckedAt,
          [actorFieldFor(scope.secondary.field)]: checked ? currentUser?.id ?? null : null,
        },
      });
    }
    if (changed.count && canonicalCheckedAt && checked) {
      await recordCleaningCheckIntervention(scope.canonical.id, currentUser?.id ?? null, canonicalCheckedAt);
    } else if (changed.count && !checked) {
      await removeUnpaidCleaningCheckIntervention(scope.canonical.id);
    }
    let notificationWarning: string | null = null;
    if (changed.count && checked && !previousCheckedAt && canonicalCheckedAt) {
      const queued = await notifyGiteChecked(
        scope.reservation.gite?.nom ?? "Gîte", canonicalCheckedAt, currentUser?.firstName, scope.canonical.id, scope.reservation.gite?.email,
      );
      if (!queued) notificationWarning = "Contrôle enregistré, mais la notification propriétaire a échoué.";
    }
    res.json({
      occurrence,
      cleaning_checked_at: canonicalCheckedAt,
      shared_with_rotation: Boolean(scope.counterpart),
      cleaning_checked_by: checked && currentUser ? { id: currentUser.id, displayName: currentUser.displayName } : null,
      notification_warning: notificationWarning,
    });
  } catch (error) { next(error); }
});

const DAY_MS = 24 * 60 * 60 * 1000;
const reservationGiteSelect = {
  id: true,
  nom: true,
  prefixe_contrat: true,
  ordre: true,
  heure_arrivee_defaut: true,
  heure_depart_defaut: true,
  electricity_price_per_kwh: true,
} as const;
const reservationPlaceholderSelect = {
  id: true,
  abbreviation: true,
  label: true,
} as const;
const reservationLinkedContractSelect = {
  id: true,
  reservation_id: true,
  numero_contrat: true,
  heure_arrivee: true,
  heure_depart: true,
  statut_reception_contrat: true,
  date_reception_contrat: true,
  signed_document_path: true,
  locataire_email: true,
  statut_paiement_arrhes: true,
  mode_paiement_arrhes: true,
  date_paiement_arrhes: true,
  statut_paiement_solde: true,
  arrhes_montant: true,
  solde_montant: true,
} as const;
const calendarReservationSelect = {
  id: true,
  gite_id: true,
  stay_group_id: true,
  hote_nom: true,
  date_entree: true,
  date_sortie: true,
  nb_nuits: true,
  nb_adultes: true,
  nb_enfants_2_17: true,
  prix_total: true,
  frais_optionnels_montant: true,
  frais_optionnels_declares: true,
  source_paiement: true,
  booking_source: true,
  options: true,
} as const;

function getCalendarServiceOptions(raw: unknown) {
  const options = fromJsonString<OptionsInput>(raw, {});
  return Object.fromEntries(OTA_OPTION_KEYS.flatMap((key) => {
    const option = options?.[key];
    if (!option?.enabled) return [];
    return [[key, { enabled: true, ...(option.inclus ? { inclus: true } : {}) }]];
  }));
}

const emptyStringToNull = (value: unknown) => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
};

const optionalNumberField = z.preprocess((value) => {
  if (value === "" || value === null || value === undefined) return undefined;
  return value;
}, z.coerce.number().min(0).optional());

const reservationPayloadSchema = z.object({
  gite_id: z.preprocess(emptyStringToNull, z.string().trim().min(1).nullable()).optional(),
  placeholder_id: z.preprocess(emptyStringToNull, z.string().trim().min(1).nullable()).optional(),
  airbnb_url: z.preprocess(emptyStringToNull, z.string().trim().url().nullable()).optional(),
  hote_nom: z.string().trim().min(1),
  telephone: z.preprocess(emptyStringToNull, z.string().trim().nullable()).optional(),
  email: z.preprocess(emptyStringToNull, z.string().trim().email().nullable()).optional(),
  date_entree: z.string().trim().min(1),
  date_sortie: z.string().trim().min(1),
  nb_adultes: z.coerce.number().int().min(0),
  nb_enfants_2_17: z.coerce.number().int().min(0).optional().default(0),
  prix_par_nuit: optionalNumberField,
  prix_total: optionalNumberField,
  price_driver: z.enum(["nightly", "total"]).optional(),
  booking_source: z.string().trim().min(1).max(100).optional(),
  source_paiement: z.preprocess(emptyStringToNull, z.string().trim().nullable()).optional(),
  commentaire: z.preprocess(emptyStringToNull, z.string().trim().nullable()).optional(),
  frais_optionnels_montant: z.coerce.number().min(0).optional().default(0),
  frais_optionnels_libelle: z.preprocess(emptyStringToNull, z.string().trim().nullable()).optional(),
  frais_optionnels_declares: z.boolean().optional().default(false),
  options: optionsSchema.prefault({}),
});
const reservationSourcePayloadSchema = z.object({
  source_paiement: z.preprocess(emptyStringToNull, z.string().trim().nullable()),
});
const integrationReservationPayloadSchema = reservationPayloadSchema.extend({
  origin_reference: z.string().trim().min(1),
});
const integrationReservationBatchSchema = z.object({
  reservations: z.array(integrationReservationPayloadSchema).min(1),
});

const importPayloadSchema = z.object({
  format: z.enum(["csv", "json"]),
  content: z.string().min(1),
  delimiter: z.enum([",", ";", "\t"]).optional(),
  gite_id: z.preprocess(emptyStringToNull, z.string().trim().min(1).nullable()).optional(),
  abbreviation_map: z.record(z.string(), z.string().trim().min(1)).optional().prefault({}),
  column_map: z.record(z.string(), z.string().trim()).optional().prefault({}),
});

const assignPlaceholderSchema = z.object({
  gite_id: z.string().trim().min(1),
});

const monthlyEnergyStartSchema = z.object({
  gite_id: z.string().trim().min(1),
});

type ReservationAssociation = {
  gite_id: string | null;
  placeholder_id: string | null;
};

type ReservationComputation = {
  dateEntree: Date;
  dateSortie: Date;
  nbNuits: number;
  prixParNuit: number;
  prixTotal: number;
};

type ReservationPeriodSegment = {
  dateEntree: Date;
  dateSortie: Date;
  nbNuits: number;
};

type ReservationPayload = z.infer<typeof reservationPayloadSchema>;
type IntegrationReservationPayload = z.infer<typeof integrationReservationPayloadSchema>;

type ImportRawRow = {
  index: number;
  data: Record<string, unknown>;
};

type ParsedImportRaw = {
  rows: ImportRawRow[];
  columnLabels: Record<string, string>;
};

type ParsedImportRow = {
  rowNumber: number;
  hote_nom: string;
  telephone: string | null;
  email: string | null;
  date_entree: string;
  date_sortie: string;
  nb_adultes: number;
  prix_par_nuit?: number;
  prix_total?: number;
  source_paiement: ReservationSource;
  commentaire: string | null;
  frais_optionnels_montant: number;
  frais_optionnels_libelle: string | null;
  frais_optionnels_declares: boolean;
  gite_abbreviation: string | null;
};

type ImportIssue = {
  row: number;
  message: string;
  blocking?: boolean;
};

const normalizeTextKey = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "");

const RESERVATION_SOURCES = [
  "Direct",
  "Abritel",
  "Airbnb",
  "Chèque",
  "Espèces",
  "HomeExchange",
  "Virement",
  "A définir",
  "Gites de France",
] as const;

type ReservationSource = (typeof RESERVATION_SOURCES)[number];

const DEFAULT_RESERVATION_SOURCE: ReservationSource = "A définir";
const LATE_CHECKOUT_DEPARTURE_TIME = "17:00";

const SOURCE_BY_NORMALIZED_KEY = new Map<string, ReservationSource>([
  [normalizeTextKey("Direct"), "Direct"],
  [normalizeTextKey("Abritel"), "Abritel"],
  [normalizeTextKey("Airbnb"), "Airbnb"],
  [normalizeTextKey("Airbnb (Not available)"), "A définir"],
  [normalizeTextKey("Chèque"), "Chèque"],
  [normalizeTextKey("Cheques"), "Chèque"],
  [normalizeTextKey("Espèces"), "Espèces"],
  [normalizeTextKey("HomeExchange"), "HomeExchange"],
  [normalizeTextKey("Virement"), "Virement"],
  [normalizeTextKey("A définir"), "A définir"],
  [normalizeTextKey("A Définir"), "A définir"],
  [normalizeTextKey("Gites de France"), "Gites de France"],
  [normalizeTextKey("Gite de France"), "Gites de France"],
]);

const shouldApplyLateCheckoutDepartureTime = (
  previousOptionsRaw: unknown,
  nextOptions: OptionsInput | null | undefined,
) => {
  const previousOptions = fromJsonString<OptionsInput>(previousOptionsRaw, {});
  return Boolean(nextOptions?.depart_tardif?.enabled) && !Boolean(previousOptions.depart_tardif?.enabled);
};

const normalizeReservationSource = (value: unknown): ReservationSource | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return SOURCE_BY_NORMALIZED_KEY.get(normalizeTextKey(trimmed)) ?? null;
};

const resolveReservationSource = (value: unknown, options?: { strict?: boolean }): ReservationSource => {
  const normalized = normalizeReservationSource(value);
  if (normalized) return normalized;

  const hasValue = typeof value === "string" ? value.trim().length > 0 : value !== null && value !== undefined;
  if (!hasValue) return DEFAULT_RESERVATION_SOURCE;

  if (options?.strict) {
    throw new Error(
      `Source invalide. Valeurs autorisées: ${RESERVATION_SOURCES.join(", ")}.`
    );
  }

  return DEFAULT_RESERVATION_SOURCE;
};

const makeUtcDate = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error("Date invalide");
  }
  return date;
};

const recentReservationImportsWhere = (now = new Date()): Prisma.ReservationWhereInput => ({
  origin_system: { in: [...RECENT_IMPORTED_RESERVATION_ORIGINS] },
  createdAt: { gte: new Date(+now - RECENT_IMPORTED_RESERVATION_WINDOW_MS), lte: now },
});

const buildReservationListWhere = (
  query: Record<string, unknown>,
  filter = getReservationListFilter(query.filter, query.recentImports),
) => {
  const giteId = typeof query.giteId === "string" ? query.giteId : undefined;
  const yearRaw = typeof query.year === "string" ? Number(query.year) : undefined;
  const monthRaw = typeof query.month === "string" ? Number(query.month) : undefined;
  const fromRaw = typeof query.from === "string" ? query.from : undefined;
  const toRaw = typeof query.to === "string" ? query.to : undefined;

  const where: Prisma.ReservationWhereInput = filter === "recent" ? recentReservationImportsWhere() : {};

  if (filter === "unassigned") {
    where.gite_id = null;
    if (giteId) where.AND = { gite_id: giteId };
  } else if (giteId) {
    where.gite_id = giteId;
  }
  if (filter === "needs-review") where.commentaire = { contains: ICAL_TO_VERIFY_MARKER };

  if (fromRaw || toRaw) {
    const from = fromRaw ? parseDateInput(fromRaw, "début de période") : undefined;
    const to = toRaw ? parseDateInput(toRaw, "fin de période") : undefined;
    if (to) {
      to.setUTCDate(to.getUTCDate() + 1);
      where.date_entree = { lt: to };
    }
    if (from) where.date_sortie = { gte: from };
  } else if (Number.isFinite(yearRaw)) {
    const year = Number(yearRaw);
    const month = Number.isFinite(monthRaw) && monthRaw && monthRaw >= 1 && monthRaw <= 12 ? Number(monthRaw) : null;
    const from = month ? makeUtcDate(year, month, 1) : makeUtcDate(year, 1, 1);
    const to = month ? makeUtcDate(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1) : makeUtcDate(year + 1, 1, 1);
    where.date_entree = {
      lt: to,
    };
    where.date_sortie = { gt: from };
  }

  return where;
};

const parseDateInput = (value: string, label: string) => {
  const raw = value.trim();
  if (!raw) throw new Error(`Date manquante: ${label}`);

  const frMatch = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (frMatch) {
    const day = Number(frMatch[1]);
    const month = Number(frMatch[2]);
    const year = Number(frMatch[3]);
    return makeUtcDate(year, month, day);
  }

  const isoDateMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    return makeUtcDate(year, month, day);
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Date invalide: ${label}`);
  }

  return makeUtcDate(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, parsed.getUTCDate());
};

const formatDateFr = (value: Date | string) => format(new Date(value), "dd/MM/yyyy");

const buildAirbnbCalendarRefreshCreateResult = async (
  association: ReservationAssociation
): Promise<AirbnbCalendarRefreshCreateResult> => {
  try {
    if (!association.gite_id) {
      return {
        status: "skipped",
        message: "Réservation sans gîte: aucun rafraîchissement Airbnb à lancer.",
      };
    }

    const gite = await prisma.gite.findUnique({
      where: { id: association.gite_id },
      select: {
        id: true,
        airbnb_listing_id: true,
      },
    });

    if (!gite?.airbnb_listing_id) {
      return {
        status: "skipped",
        message: "Le gîte n'a pas d'ID Airbnb configuré.",
      };
    }

    return queueAirbnbCalendarRefresh({
      giteId: gite.id,
      listingId: gite.airbnb_listing_id,
    });
  } catch (error) {
    return {
      status: "skipped",
      message: error instanceof Error ? error.message : "Le rafraîchissement Airbnb n'a pas pu être préparé.",
    };
  }
};

const computePrices = (
  nights: number,
  prixParNuit: number | undefined,
  prixTotal: number | undefined,
  priceDriver: "nightly" | "total" | undefined
) => {
  if (!prixParNuit && prixParNuit !== 0 && !prixTotal && prixTotal !== 0) {
    throw new Error("Renseignez au moins un prix (par nuit ou total).");
  }

  const hasNightly = prixParNuit !== undefined;
  const hasTotal = prixTotal !== undefined;

  if ((priceDriver === "nightly" || (!hasTotal && hasNightly)) && hasNightly) {
    const nightly = round2(prixParNuit);
    return {
      prixParNuit: nightly,
      prixTotal: round2(nightly * nights),
    };
  }

  if ((priceDriver === "total" || (!hasNightly && hasTotal)) && hasTotal) {
    const total = round2(prixTotal);
    return {
      prixTotal: total,
      prixParNuit: nights > 0 ? round2(total / nights) : 0,
    };
  }

  const nightly = round2(prixParNuit ?? 0);
  return {
    prixParNuit: nightly,
    prixTotal: round2(nightly * nights),
  };
};

const computeReservationFields = (payload: z.infer<typeof reservationPayloadSchema>): ReservationComputation => {
  const dateEntree = parseDateInput(payload.date_entree, "date_entree");
  const dateSortie = parseDateInput(payload.date_sortie, "date_sortie");
  const nbNuits = Math.round((dateSortie.getTime() - dateEntree.getTime()) / DAY_MS);

  if (nbNuits <= 0) {
    throw new Error("La date de sortie doit être postérieure à la date d'entrée.");
  }

  const prices = computePrices(nbNuits, payload.prix_par_nuit, payload.prix_total, payload.price_driver);

  return {
    dateEntree,
    dateSortie,
    nbNuits,
    prixParNuit: prices.prixParNuit,
    prixTotal: prices.prixTotal,
  };
};

const requireIntegrationToken = async (req: any, res: any, next: (err?: unknown) => void) => {
  try {
    if (!(await verifyScopedApiToken(req, "reservations:write"))) {
      return res.status(401).json({ error: "Jeton d'intégration invalide, expiré, révoqué ou hors scope." });
    }
    return next();
  } catch (error) {
    return next(error);
  }
};

const splitReservationByMonth = (dateEntree: Date, dateSortie: Date): ReservationPeriodSegment[] => {
  if (dateSortie.getTime() <= dateEntree.getTime()) return [];

  const segments: ReservationPeriodSegment[] = [];
  let cursor = dateEntree;

  while (cursor.getTime() < dateSortie.getTime()) {
    const monthStartNext = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
    const segmentEnd = monthStartNext.getTime() < dateSortie.getTime() ? monthStartNext : dateSortie;
    const nbNuits = Math.round((segmentEnd.getTime() - cursor.getTime()) / DAY_MS);

    if (nbNuits > 0) {
      segments.push({
        dateEntree: cursor,
        dateSortie: segmentEnd,
        nbNuits,
      });
    }

    cursor = segmentEnd;
  }

  return segments;
};

const allocateAmountByNights = (total: number, segments: ReservationPeriodSegment[]) => {
  if (segments.length === 0) return [] as number[];

  const roundedTotal = round2(total);
  const totalNights = segments.reduce((sum, segment) => sum + segment.nbNuits, 0);
  if (totalNights <= 0) return segments.map(() => 0);

  let allocated = 0;
  return segments.map((segment, index) => {
    if (index === segments.length - 1) {
      const remaining = round2(roundedTotal - allocated);
      return remaining === 0 ? 0 : remaining;
    }

    const amount = round2((roundedTotal * segment.nbNuits) / totalNights);
    allocated = round2(allocated + amount);
    return amount;
  });
};

const buildReservationSegmentRecords = (
  payload: ReservationPayload | IntegrationReservationPayload,
  association: ReservationAssociation,
  originData?: ReturnType<typeof buildReservationOriginData>,
  stayGroupId?: string,
) => {
  const computed = computeReservationFields(payload);
  const segments: ReservationPeriodSegment[] = [
    {
      dateEntree: computed.dateEntree,
      dateSortie: computed.dateSortie,
      nbNuits: computed.nbNuits,
    },
  ];

  const priceTotalsBySegment = allocateAmountByNights(computed.prixTotal, segments);
  const optionalFeesBySegment = allocateAmountByNights(round2(payload.frais_optionnels_montant ?? 0), segments);
  const encodedOptions = encodeJsonField(payload.options ?? {});
  const source_paiement = resolveReservationSource(payload.booking_source && ["Direct", "Airbnb", "Abritel", "Gites de France", "HomeExchange"].includes(payload.booking_source) ? payload.booking_source : payload.source_paiement, { strict: true });

  return {
    computed,
    source_paiement,
    records: segments.map((segment, index) => {
      const prixTotal = priceTotalsBySegment[index] ?? 0;
      const prixParNuit = segment.nbNuits > 0 ? round2(prixTotal / segment.nbNuits) : 0;

      return {
        segment,
        data: {
          gite_id: association.gite_id,
          stay_group_id: stayGroupId ?? crypto.randomUUID(),
          placeholder_id: association.placeholder_id,
          ...(originData ?? {}),
          airbnb_url: payload.airbnb_url ?? null,
          hote_nom: payload.hote_nom,
          telephone: payload.telephone ?? null,
          email: payload.email ?? null,
          date_entree: segment.dateEntree,
          date_sortie: segment.dateSortie,
          nb_nuits: segment.nbNuits,
          nb_adultes: payload.nb_adultes,
          nb_enfants_2_17: payload.nb_enfants_2_17 ?? 0,
          prix_par_nuit: prixParNuit,
          prix_total: prixTotal,
          booking_source: payload.booking_source ?? null,
          source_paiement,
          commentaire: payload.commentaire ?? null,
          remise_montant: 0,
          commission_channel_mode: "euro",
          commission_channel_value: 0,
          frais_optionnels_montant: optionalFeesBySegment[index] ?? 0,
          frais_optionnels_libelle: payload.frais_optionnels_libelle ?? null,
          frais_optionnels_declares: payload.frais_optionnels_declares ?? false,
          options: encodedOptions,
        },
      };
    }),
  };
};

const normalizeAssociation = (payload: z.infer<typeof reservationPayloadSchema>): ReservationAssociation => {
  const giteId = payload.gite_id ?? null;
  const placeholderId = giteId ? null : payload.placeholder_id ?? null;

  if (!giteId && !placeholderId) {
    throw new Error("Chaque réservation doit être associée à un gîte ou à un placeholder.");
  }

  return {
    gite_id: giteId,
    placeholder_id: placeholderId,
  };
};

const ensureAssociationExists = async (association: ReservationAssociation) => {
  if (association.gite_id) {
    const gite = await prisma.gite.findUnique({ where: { id: association.gite_id }, select: { id: true, taxe_sejour_config: true } });
    if (!gite) throw new Error("Gîte introuvable pour cette réservation.");
    return parseTouristTaxSettings(gite.taxe_sejour_config);
  }

  if (association.placeholder_id) {
    const placeholder = await prisma.reservationPlaceholder.findUnique({
      where: { id: association.placeholder_id },
      select: { id: true },
    });
    if (!placeholder) throw new Error("Placeholder introuvable pour cette réservation.");
  }
  return null;
};

const findConflicts = async (params: {
  association: ReservationAssociation;
  dateEntree: Date;
  dateSortie: Date;
  excludeId?: string;
  excludeIds?: string[];
}, db: Pick<TenantTransactionClient, "reservation"> = prisma) => {
  const where: any = {
    date_entree: { lt: params.dateSortie },
    date_sortie: { gt: params.dateEntree },
  };

  if (params.association.gite_id) Object.assign(where, blockingGiteWhere(params.association.gite_id));
  if (params.association.placeholder_id) where.placeholder_id = params.association.placeholder_id;
  const excludedIds = [...new Set([params.excludeId, ...(params.excludeIds ?? [])].filter(Boolean))];
  if (excludedIds.length === 1) where.NOT = { id: excludedIds[0] };
  if (excludedIds.length > 1) where.NOT = { id: { in: excludedIds } };

  return db.reservation.findMany({
    where,
    include: {
      gite: { select: reservationGiteSelect },
      placeholder: { select: reservationPlaceholderSelect },
    },
    orderBy: { date_entree: "asc" },
  });
};

const buildConflictPayload = (conflicts: any[], giteId?: string | null) => ({
  error: giteId && conflicts.some((conflict) => conflict.gite_id !== giteId)
    ? "Ces dates sont déjà réservées sur un hébergement lié."
    : "Chevauchement détecté sur ce gîte.",
  conflicts: conflicts.map((conflict) => ({
    id: conflict.id,
    hote_nom: conflict.hote_nom,
    date_entree: conflict.date_entree,
    date_sortie: conflict.date_sortie,
    gite: conflict.gite,
    placeholder: conflict.placeholder,
    label: `${conflict.gite_id !== giteId && giteId && conflict.gite ? conflict.gite.nom + " · " : ""}${conflict.hote_nom} (${formatDateFr(conflict.date_entree)} - ${formatDateFr(conflict.date_sortie)})`,
  })),
});

const hydrateReservation = (reservation: any) => {
  const energyTracking = parseReservationEnergyTracking(reservation.energy_tracking);
  const energySummary = summarizeReservationEnergyTracking(energyTracking);

  return {
    ...reservation,
    booking_source: getBookingSource(reservation),
    origin_system: getReservationOriginSystem(reservation),
    origin_reference: reservation.origin_reference ?? null,
    export_to_ical: shouldExportReservationToIcal(reservation),
    prix_par_nuit: toNumber(reservation.prix_par_nuit),
    prix_total: toNumber(reservation.prix_total),
    nb_enfants_2_17: Math.max(0, Number(reservation.nb_enfants_2_17) || 0),
    remise_montant: toNumber(reservation.remise_montant),
    commission_channel_mode: "euro",
    commission_channel_value: 0,
    frais_optionnels_montant: toNumber(reservation.frais_optionnels_montant),
    options: fromJsonString<OptionsInput>(reservation.options, {}),
    stay_group_id: typeof reservation.stay_group_id === "string" ? reservation.stay_group_id : null,
    energy_consumption_kwh:
      toNumber(reservation.energy_consumption_kwh) || energySummary.energy_consumption_kwh,
    energy_cost_eur:
      toNumber(reservation.energy_cost_eur) || energySummary.energy_cost_eur,
    energy_price_per_kwh:
      reservation.energy_price_per_kwh == null
        ? energySummary.energy_price_per_kwh
        : toNumber(reservation.energy_price_per_kwh),
    energy_tracking: energyTracking,
  };
};

const buildGroupedStayReservation = (rows: any[]) => {
  if (rows.length === 0) return null;

  const sorted = [...rows].sort((left, right) => {
    const byDate = toUnix(left.date_entree) - toUnix(right.date_entree);
    if (byDate !== 0) return byDate;
    return String(left.id).localeCompare(String(right.id));
  });
  const primary = sorted[0];
  const dateEntree = sorted.reduce(
    (min, row) => (toUnix(row.date_entree) < toUnix(min) ? row.date_entree : min),
    primary.date_entree,
  );
  const dateSortie = sorted.reduce(
    (max, row) => (toUnix(row.date_sortie) > toUnix(max) ? row.date_sortie : max),
    primary.date_sortie,
  );
  const prixTotal = round2(sorted.reduce((sum, row) => sum + toNumber(row.prix_total), 0));
  const fraisOptionnelsMontant = round2(
    sorted.reduce((sum, row) => sum + toNumber(row.frais_optionnels_montant), 0),
  );
  const nbNuits = Math.max(0, Math.round((toUnix(dateSortie) - toUnix(dateEntree)) / DAY_MS));

  return {
    ...primary,
    id: primary.id,
    date_entree: dateEntree,
    date_sortie: dateSortie,
    nb_nuits: nbNuits,
    prix_total: prixTotal,
    prix_par_nuit: nbNuits > 0 ? round2(prixTotal / nbNuits) : 0,
    frais_optionnels_montant: fraisOptionnelsMontant,
    ...(sorted.some((row) => hasIcalToVerifyMarker(row.commentaire)) ? {
      commentaire: buildCommentWithIcalToVerifyMarker(primary.commentaire, true),
    } : {}),
  };
};

const loadGroupedStayRows = async (reservation: any) => {
  const stayGroupId = typeof reservation.stay_group_id === "string" ? reservation.stay_group_id.trim() : "";
  if (!stayGroupId) return [reservation];

  const rows = await prisma.reservation.findMany({
    where: { stay_group_id: stayGroupId },
    include: {
      gite: {
        select: {
          ...reservationGiteSelect,
          heure_arrivee_defaut: true,
          heure_depart_defaut: true,
        },
      },
      placeholder: { select: reservationPlaceholderSelect },
    },
    orderBy: [{ date_entree: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });

  return rows.length > 0 ? rows : [reservation];
};

const coalesceGroupedReservationRows = async (
  reservations: any[],
  query: { include?: any; select?: any },
) => {
  const stayGroupIds = [
    ...new Set(
      reservations
        .map((reservation) => (typeof reservation.stay_group_id === "string" ? reservation.stay_group_id.trim() : ""))
        .filter(Boolean),
    ),
  ];
  if (stayGroupIds.length === 0) return reservations;

  const groupedRows = query.include
    ? await prisma.reservation.findMany({
        where: { stay_group_id: { in: stayGroupIds } },
        include: query.include,
        orderBy: [{ date_entree: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      })
    : await prisma.reservation.findMany({
        where: { stay_group_id: { in: stayGroupIds } },
        select: query.select,
        orderBy: [{ date_entree: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      });
  const rowsByStayGroupId = new Map<string, any[]>();
  for (const row of groupedRows as any[]) {
    const stayGroupId = typeof row.stay_group_id === "string" ? row.stay_group_id.trim() : "";
    if (!stayGroupId) continue;
    rowsByStayGroupId.set(stayGroupId, [...(rowsByStayGroupId.get(stayGroupId) ?? []), row]);
  }

  const seenStayGroupIds = new Set<string>();
  const coalesced: any[] = [];
  for (const reservation of reservations) {
    const stayGroupId =
      typeof reservation.stay_group_id === "string" ? reservation.stay_group_id.trim() : "";
    const groupRows = stayGroupId ? rowsByStayGroupId.get(stayGroupId) ?? [] : [];
    if (groupRows.length <= 1) {
      coalesced.push(reservation);
      continue;
    }
    if (seenStayGroupIds.has(stayGroupId)) continue;
    seenStayGroupIds.add(stayGroupId);
    coalesced.push(buildGroupedStayReservation(groupRows) ?? reservation);
  }

  return coalesced;
};

const hydrateReservationLinkedContract = (contract: any) => ({
  id: contract.id,
  numero_contrat: contract.numero_contrat,
  heure_arrivee:
    typeof contract.heure_arrivee === "string" && contract.heure_arrivee.trim()
      ? contract.heure_arrivee.trim()
      : null,
  heure_depart:
    typeof contract.heure_depart === "string" && contract.heure_depart.trim()
      ? contract.heure_depart.trim()
      : null,
  statut_paiement_arrhes: contract.statut_paiement_arrhes,
  mode_paiement_arrhes: contract.mode_paiement_arrhes ?? null,
  date_paiement_arrhes: contract.date_paiement_arrhes ?? null,
  total_montant: round2(toNumber(contract.arrhes_montant) + toNumber(contract.solde_montant)),
  statut_paiement_solde: contract.statut_paiement_solde,
  arrhes_montant: toNumber(contract.arrhes_montant),
  solde_montant: getRemainingDueAmount(
    contract.solde_montant,
    contract.statut_paiement_solde,
  ),
});

const loadLinkedContracts = async (reservationIds: string[]) => {
  const uniqueReservationIds = [...new Set(reservationIds.filter(Boolean))];
  if (uniqueReservationIds.length === 0) {
    return [];
  }

  if ((process.env.DATABASE_URL ?? "").startsWith("file:")) {
    return prisma.$queryRaw<
      Prisma.ContratGetPayload<{ select: typeof reservationLinkedContractSelect }>[]
    >(Prisma.sql`
      SELECT
        "id",
        "reservation_id",
        "numero_contrat",
        "heure_arrivee",
        "heure_depart",
        "statut_reception_contrat",
        "date_reception_contrat",
        "signed_document_path",
        "locataire_email",
        "statut_paiement_arrhes",
        "mode_paiement_arrhes",
        "date_paiement_arrhes",
        "statut_paiement_solde",
        "arrhes_montant",
        "solde_montant"
      FROM "contrats"
      WHERE "reservation_id" IN (${Prisma.join(uniqueReservationIds)})
      ORDER BY "date_creation" DESC, "id" DESC
    `);
  }

  return prisma.contrat.findMany({
    where: {
      reservation_id: {
        in: uniqueReservationIds,
      },
    },
    select: reservationLinkedContractSelect,
    orderBy: [{ date_creation: "desc" }, { id: "desc" }],
  });
};

const reservationDocumentAccess = (req: Request, user?: AppUserSummary) => {
  if (req.query?.documents !== "1") return undefined;
  return {
    contracts: !user || (user.permissions.canViewAmounts && hasBusinessPermission(user, "contracts:read")),
    invoices: !user || (user.permissions.canViewAmounts && hasBusinessPermission(user, "invoices:read")),
  };
};

const attachLinkedContractsToReservations = async <T extends { id: string; stay_group_id?: string | null; commentaire?: string | null }>(
  reservations: T[],
  documentAccess?: ReturnType<typeof reservationDocumentAccess>,
) => {
  if (reservations.length === 0) {
    return reservations.map((reservation) => ({
      ...reservation,
      linked_contract: null,
      linked_invoice: null,
    }));
  }

  if (!process.env.DATABASE_URL) {
    return reservations.map((reservation) => ({
      ...reservation,
      linked_contract: null,
      linked_invoice: null,
    }));
  }

  const visibleReservationIds = reservations.map((reservation) => reservation.id);
  const stayGroupIds = [
    ...new Set(
      reservations
        .map((reservation) => (typeof reservation.stay_group_id === "string" ? reservation.stay_group_id.trim() : ""))
        .filter(Boolean),
    ),
  ];
  const groupedReservationRows =
    stayGroupIds.length > 0
      ? await prisma.reservation.findMany({
          where: { stay_group_id: { in: stayGroupIds } },
          select: { id: true, stay_group_id: true, commentaire: true },
        })
      : [];
  const reservationGroupById = new Map<string, string>();
  const groupsNeedingReview = new Set<string>();
  for (const row of groupedReservationRows) {
    if (!row.stay_group_id) continue;
    reservationGroupById.set(row.id, row.stay_group_id);
    if (hasIcalToVerifyMarker(row.commentaire)) groupsNeedingReview.add(row.stay_group_id);
  }
  for (const reservation of reservations) {
    if (reservation.stay_group_id) {
      reservationGroupById.set(reservation.id, reservation.stay_group_id);
    }
  }

  const linkedReservationIds = [...new Set([...visibleReservationIds, ...groupedReservationRows.map((row) => row.id)])];
  const [contracts, invoices, paymentsByReservationId, trackingByReservationId] = await Promise.all([
    loadLinkedContracts(linkedReservationIds),
    prisma.facture.findMany({
      where: {
        document_kind: "invoice",
        OR: [
          { reservation_id: { in: linkedReservationIds } },
          { reservation_items: { not: encodeJsonField([]) } },
        ],
      },
      select: { id: true, numero_facture: true, reservation_id: true, reservation_items: true },
      orderBy: [{ date_creation: "desc" }, { id: "desc" }],
    }),
    reservationPaymentsForIds(visibleReservationIds),
    loadReservationPaymentTracking(visibleReservationIds),
  ]);

  const linkedContractByReservationId = new Map<
    string,
    ReturnType<typeof hydrateReservationLinkedContract>
  >();
  const linkedContractByGroupId = new Map<
    string,
    ReturnType<typeof hydrateReservationLinkedContract>
  >();
  for (const contract of contracts) {
    if (!contract.reservation_id) continue;
    const hydratedContract = hydrateReservationLinkedContract(contract);
    if (!linkedContractByReservationId.has(contract.reservation_id)) {
      linkedContractByReservationId.set(contract.reservation_id, hydratedContract);
    }
    const groupId = reservationGroupById.get(contract.reservation_id);
    if (groupId && !linkedContractByGroupId.has(groupId)) {
      linkedContractByGroupId.set(groupId, hydratedContract);
    }
  }

  const linkedInvoiceByReservationId = new Map<string, { id: string; numero_facture: string }>();
  const linkedInvoiceByGroupId = new Map<string, { id: string; numero_facture: string }>();
  const invoiceLinks: Array<{ ids: Set<string>; invoice: { id: string; numero_facture: string } }> = [];
  for (const invoice of invoices) {
    const linkedIds = new Set([
      ...(invoice.reservation_id ? [invoice.reservation_id] : []),
      ...fromJsonString<Array<{ reservation_id: string }>>(invoice.reservation_items, [])
        .map((item) => item.reservation_id),
    ]);
    const linkedInvoice = { id: invoice.id, numero_facture: invoice.numero_facture };
    if (documentAccess?.invoices) invoiceLinks.push({ ids: linkedIds, invoice: linkedInvoice });
    for (const reservationId of linkedIds) {
      if (!linkedInvoiceByReservationId.has(reservationId)) {
        linkedInvoiceByReservationId.set(reservationId, linkedInvoice);
      }
      const groupId = reservationGroupById.get(reservationId);
      if (groupId && !linkedInvoiceByGroupId.has(groupId)) {
        linkedInvoiceByGroupId.set(groupId, linkedInvoice);
      }
    }
  }

  return reservations.map((reservation) => ({
    ...reservation,
    ...(reservation.stay_group_id && groupsNeedingReview.has(reservation.stay_group_id) ? {
      commentaire: buildCommentWithIcalToVerifyMarker(reservation.commentaire, true),
    } : {}),
    payment_tracking: trackingByReservationId.get(reservation.id) ?? null,
    online_payment: paymentsByReservationId.get(reservation.id) ?? null,
    linked_contract:
      linkedContractByReservationId.get(reservation.id) ??
      (reservation.stay_group_id ? linkedContractByGroupId.get(reservation.stay_group_id) : null) ??
      null,
    linked_invoice:
      linkedInvoiceByReservationId.get(reservation.id) ??
      (reservation.stay_group_id ? linkedInvoiceByGroupId.get(reservation.stay_group_id) : null) ??
      null,
    ...(documentAccess ? {
      linked_documents: {
        contracts: documentAccess.contracts ? contracts.filter((contract) => contract.reservation_id === reservation.id || (
          reservation.stay_group_id && contract.reservation_id && reservationGroupById.get(contract.reservation_id) === reservation.stay_group_id
        )).map((contract) => ({
          id: contract.id,
          numero_contrat: contract.numero_contrat,
          statut_reception_contrat: contract.statut_reception_contrat,
          date_reception_contrat: contract.date_reception_contrat,
          has_signed_document: Boolean(contract.signed_document_path),
          has_recipient_email: Boolean(contract.locataire_email?.trim()),
          statut_paiement_arrhes: contract.statut_paiement_arrhes,
          mode_paiement_arrhes: contract.mode_paiement_arrhes,
          date_paiement_arrhes: contract.date_paiement_arrhes,
          statut_paiement_solde: contract.statut_paiement_solde,
          arrhes_montant: toNumber(contract.arrhes_montant),
          solde_montant: getRemainingDueAmount(contract.solde_montant, contract.statut_paiement_solde),
        })) : [],
        invoices: invoiceLinks.filter(({ ids }) => ids.has(reservation.id) || (
          reservation.stay_group_id && groupedReservationRows.some((row) => row.stay_group_id === reservation.stay_group_id && ids.has(row.id))
        )).map(({ invoice }) => invoice),
      },
    } : {}),
  }));
};

const hydrateReservationWithLinkedContract = async (reservation: any, documentAccess?: ReturnType<typeof reservationDocumentAccess>) => {
  const [hydrated] = await attachLinkedContractsToReservations([
    hydrateReservation(reservation),
  ], documentAccess);
  return hydrated;
};

const loadIntegratedReservationRows = async (originReference: string) =>
  prisma.reservation.findMany({
    where: {
      origin_system: "what-today",
      origin_reference: originReference,
    },
    orderBy: [{ date_entree: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });

const syncIntegratedReservationRows = async (params: {
  payload: IntegrationReservationPayload;
  association: ReservationAssociation;
  existingRows: any[];
}) => {
  if (!params.existingRows.length && params.association.gite_id && !params.payload.options?.tourist_tax) {
    const tax = await newReservationTouristTax(params.association.gite_id, getBookingSource(params.payload));
    if (tax) params.payload.options = { ...params.payload.options, tourist_tax: tax };
  }
  const prepared = buildReservationSegmentRecords(
    params.payload,
    params.association,
    buildReservationOriginData({
      originSystem: "what-today",
      originReference: params.payload.origin_reference,
      exportToIcal: true,
    }),
    params.existingRows[0]?.stay_group_id || crypto.randomUUID(),
  );
  const existingIds = params.existingRows.map((row) => row.id);
  const conflictById = new Map<string, any>();

  for (const { segment } of prepared.records) {
    const conflicts = await findConflicts({
      association: params.association,
      dateEntree: segment.dateEntree,
      dateSortie: segment.dateSortie,
      excludeIds: existingIds,
    });
    for (const conflict of conflicts) {
      conflictById.set(conflict.id, conflict);
    }
  }

  if (conflictById.size > 0) {
    return {
      conflict: buildConflictPayload([...conflictById.values()], params.association.gite_id),
      reservations: null,
      createdCount: 0,
      updatedCount: 0,
    };
  }

  const reservations = await prisma.$transaction(async (tx) => {
    const synced: any[] = [];

    for (let index = 0; index < prepared.records.length; index += 1) {
      const record = prepared.records[index];
      const existing = params.existingRows[index];

      if (existing) {
        const updated = await tx.reservation.update({
          where: { id: existing.id },
          data: record.data,
          include: {
            gite: { select: { id: true, nom: true, prefixe_contrat: true, ordre: true } },
            placeholder: { select: { id: true, abbreviation: true, label: true } },
          },
        });
        synced.push(updated);
        continue;
      }

      const created = await tx.reservation.create({
        data: record.data,
        include: {
          gite: { select: { id: true, nom: true, prefixe_contrat: true, ordre: true } },
          placeholder: { select: { id: true, abbreviation: true, label: true } },
        },
      });
      synced.push(created);
    }

    const primaryReservationId = synced[0]?.id ?? null;
    if (primaryReservationId) {
      for (const extra of params.existingRows.slice(prepared.records.length)) {
        await tx.contrat.updateMany({
          where: { reservation_id: extra.id },
          data: { reservation_id: primaryReservationId },
        });
        await tx.facture.updateMany({
          where: { reservation_id: extra.id },
          data: { reservation_id: primaryReservationId },
        });
        await tx.reservation.delete({ where: { id: extra.id } });
      }
    }

    return synced;
  });

  return {
    conflict: null,
    reservations,
    createdCount: Math.max(0, prepared.records.length - params.existingRows.length),
    updatedCount: Math.min(prepared.records.length, params.existingRows.length),
  };
};

const toUnix = (value: Date | string) => new Date(value).getTime();

const isSameStayIdentity = (
  left: Pick<{ hote_nom: string; date_entree: Date | string; date_sortie: Date | string }, "hote_nom" | "date_entree" | "date_sortie">,
  right: Pick<{ hote_nom: string; date_entree: Date | string; date_sortie: Date | string }, "hote_nom" | "date_entree" | "date_sortie">
) =>
  normalizeTextKey(left.hote_nom) === normalizeTextKey(right.hote_nom) &&
  toUnix(left.date_entree) === toUnix(right.date_entree) &&
  toUnix(left.date_sortie) === toUnix(right.date_sortie);

const IMPORT_JSON_KEYS = {
  hote_nom: normalizeTextKey("hote"),
  telephone: normalizeTextKey("telephone"),
  email: normalizeTextKey("email"),
  date_entree: normalizeTextKey("date entree"),
  date_sortie: normalizeTextKey("date sortie"),
  nb_adultes: normalizeTextKey("nb adultes"),
  prix_par_nuit: normalizeTextKey("prix par nuit"),
  prix_total: normalizeTextKey("prix total"),
  source_paiement: normalizeTextKey("source"),
  commentaire: normalizeTextKey("commentaire"),
  gite_abbreviation: normalizeTextKey("gite"),
} as const;

const GROUPED_GITE_KEYS = new Set([
  IMPORT_JSON_KEYS.gite_abbreviation,
  normalizeTextKey("gîte"),
  normalizeTextKey("abbreviation"),
  normalizeTextKey("abreviation"),
  normalizeTextKey("prefixe"),
  normalizeTextKey("codegite"),
]);

const IMPORT_DEFAULT_COLUMN_LABELS: Record<string, string> = {
  [IMPORT_JSON_KEYS.hote_nom]: "Hôte",
  [IMPORT_JSON_KEYS.telephone]: "Téléphone",
  [IMPORT_JSON_KEYS.email]: "Email",
  [IMPORT_JSON_KEYS.date_entree]: "Date entrée",
  [IMPORT_JSON_KEYS.date_sortie]: "Date sortie",
  [IMPORT_JSON_KEYS.nb_adultes]: "Nb adultes",
  [IMPORT_JSON_KEYS.prix_par_nuit]: "Prix par nuit",
  [IMPORT_JSON_KEYS.prix_total]: "Prix total",
  [IMPORT_JSON_KEYS.source_paiement]: "Source paiement",
  [IMPORT_JSON_KEYS.commentaire]: "Commentaire",
  [IMPORT_JSON_KEYS.gite_abbreviation]: "Gîte",
};

const registerColumnLabel = (labels: Record<string, string>, normalizedKey: string, rawLabel: string) => {
  if (!normalizedKey) return;
  if (labels[normalizedKey]) return;
  const trimmed = rawLabel.trim();
  labels[normalizedKey] = trimmed.length > 0 ? trimmed : normalizedKey;
};

const toNormalizedImportRow = (source: Record<string, unknown>, columnLabels: Record<string, string>) => {
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    const normalizedKey = normalizeTextKey(key);
    if (!normalizedKey) continue;
    data[normalizedKey] = value;
    registerColumnLabel(columnLabels, normalizedKey, key);
  }
  return data;
};

const inferArchiveSourceIndex = (row: unknown[]) => {
  for (let index = row.length - 1; index >= 3; index -= 1) {
    if (normalizeReservationSource(row[index])) return index;
  }

  if (row.length >= 9) {
    const lastIndex = row.length - 1;
    const last = row[lastIndex];
    const beforeLast = row[lastIndex - 1];
    if (typeof last === "string" && typeof beforeLast === "string") return lastIndex - 1;
    if (typeof last === "string") return lastIndex;
    if (typeof beforeLast === "string") return lastIndex - 1;
  }

  if (row.length === 8) {
    return 7;
  }

  return -1;
};

const buildArchiveIndexedRow = (
  row: unknown[],
  groupedGite: string | null,
  columnLabels: Record<string, string>
): Record<string, unknown> => {
  const sourceIndex = inferArchiveSourceIndex(row);
  const nbAdultesIndex = sourceIndex >= 3 ? sourceIndex - 3 : 5;
  const prixParNuitIndex = sourceIndex >= 2 ? sourceIndex - 2 : 6;
  const prixTotalIndex = sourceIndex >= 1 ? sourceIndex - 1 : 7;
  for (const [key, label] of Object.entries(IMPORT_DEFAULT_COLUMN_LABELS)) {
    registerColumnLabel(columnLabels, key, label);
  }
  const data: Record<string, unknown> = {
    [IMPORT_JSON_KEYS.hote_nom]: row[0],
    [IMPORT_JSON_KEYS.date_entree]: row[1],
    [IMPORT_JSON_KEYS.date_sortie]: row[2],
    [IMPORT_JSON_KEYS.nb_adultes]: row[nbAdultesIndex],
    [IMPORT_JSON_KEYS.prix_par_nuit]: row[prixParNuitIndex],
    [IMPORT_JSON_KEYS.prix_total]: row[prixTotalIndex],
    [IMPORT_JSON_KEYS.source_paiement]: sourceIndex >= 0 ? row[sourceIndex] : undefined,
  };

  if (groupedGite && groupedGite.trim().length > 0) {
    data[IMPORT_JSON_KEYS.gite_abbreviation] = groupedGite;
  }
  const commentaireIndex = sourceIndex >= 0 ? sourceIndex + 1 : 8;
  if (row[commentaireIndex] !== undefined) {
    data[IMPORT_JSON_KEYS.commentaire] = row[commentaireIndex];
  }
  return data;
};

const parseMoney = (value: unknown): number | undefined => {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  const normalized = text.replace(/\s/g, "").replace(/€/g, "").replace(/,/g, ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const parseInteger = (value: unknown, fallback: number): number => {
  if (value === null || value === undefined) return fallback;
  const parsed = Number(String(value).trim());
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.round(parsed));
};

const parseBoolean = (value: unknown, fallback = false) => {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value !== "string") return fallback;
  const normalized = normalizeTextKey(value);
  if (["oui", "true", "1", "declare", "declared"].includes(normalized)) return true;
  if (["non", "false", "0", "nondeclare", "undeclared"].includes(normalized)) return false;
  return fallback;
};

const parseCsvLine = (line: string, delimiter: string) => {
  const values: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes && char === delimiter) {
      values.push(current);
      current = "";
      continue;
    }
    current += char;
  }

  values.push(current);
  return values.map((value) => value.trim());
};

const parseCsvRows = (content: string, delimiter?: string): ParsedImportRaw => {
  const lines = content
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0);

  if (lines.length < 2) {
    throw new Error("Le CSV doit contenir un en-tête et au moins une ligne.");
  }

  const detectedDelimiter =
    delimiter ??
    (() => {
      const header = lines[0] ?? "";
      const semicolons = (header.match(/;/g) ?? []).length;
      const commas = (header.match(/,/g) ?? []).length;
      return semicolons >= commas ? ";" : ",";
    })();

  const rawHeaders = parseCsvLine(lines[0], detectedDelimiter);
  const headers = rawHeaders.map((header, idx) => normalizeTextKey(header) || `column${idx + 1}`);
  const columnLabels: Record<string, string> = {};
  headers.forEach((header, idx) => {
    registerColumnLabel(columnLabels, header, rawHeaders[idx] ?? "");
  });

  const rows: ImportRawRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const values = parseCsvLine(lines[i], detectedDelimiter);
    const data: Record<string, unknown> = {};
    headers.forEach((header, idx) => {
      data[header] = values[idx] ?? "";
    });
    rows.push({ index: i + 1, data });
  }

  return { rows, columnLabels };
};

const parseJsonRows = (content: string): ParsedImportRaw => {
  const parsed = JSON.parse(content);
  const columnLabels: Record<string, string> = { ...IMPORT_DEFAULT_COLUMN_LABELS };
  const rows = Array.isArray(parsed)
    ? (parsed as unknown[])
    : parsed && typeof parsed === "object" && Array.isArray((parsed as any).rows)
      ? ((parsed as any).rows as unknown[])
      : null;

  if (rows) {
    return {
      rows: rows.map((row, idx) => {
        if (Array.isArray(row)) {
          return { index: idx + 1, data: buildArchiveIndexedRow(row, null, columnLabels) };
        }

        const source = typeof row === "object" && row !== null ? (row as Record<string, unknown>) : {};
        return { index: idx + 1, data: toNormalizedImportRow(source, columnLabels) };
      }),
      columnLabels,
    };
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const groupedRows: ImportRawRow[] = [];
    let index = 1;

    for (const [groupedGite, groupRows] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(groupRows)) continue;

      for (const row of groupRows) {
        let data: Record<string, unknown>;
        if (Array.isArray(row)) {
          data = buildArchiveIndexedRow(row, groupedGite, columnLabels);
        } else if (row && typeof row === "object") {
          data = toNormalizedImportRow(row as Record<string, unknown>, columnLabels);
          const hasGiteKey = [...GROUPED_GITE_KEYS].some((key) => data[key] !== undefined);
          if (!hasGiteKey && groupedGite.trim().length > 0) {
            data[IMPORT_JSON_KEYS.gite_abbreviation] = groupedGite;
            registerColumnLabel(columnLabels, IMPORT_JSON_KEYS.gite_abbreviation, "Gîte");
          }
        } else {
          data = {};
        }

        groupedRows.push({ index, data });
        index += 1;
      }
    }

    if (groupedRows.length > 0) {
      return { rows: groupedRows, columnLabels };
    }
  }

  throw new Error(
    "Le JSON doit être un tableau d'objets, un objet avec une clé rows, ou un objet d'archives groupées par gîte."
  );
};

const pickRawField = (row: Record<string, unknown>, aliases: string[]) => {
  for (const alias of aliases) {
    const key = normalizeTextKey(alias);
    if (row[key] !== undefined) return row[key];
  }
  return undefined;
};

const importFieldAliases = {
  hote_nom: ["nom de l'hote", "nom hote", "hote", "host", "nom", "locataire", "locataire_nom"],
  telephone: ["telephone", "téléphone", "tel", "numero", "numero de telephone", "portable", "mobile", "phone"],
  email: ["email", "e-mail", "mail", "courriel", "locataire_email"],
  date_entree: ["date entree", "date d'entree", "entree", "checkin", "date_arrivee", "arrivee"],
  date_sortie: ["date sortie", "sortie", "checkout", "date_depart", "depart"],
  nb_adultes: ["nb adultes", "adultes", "adults", "nombre adultes"],
  prix_par_nuit: ["prix par nuit", "prix_nuit", "prixnuit", "nightly", "nightly rate"],
  prix_total: ["prix total", "total", "totalprice", "montant total"],
  source_paiement: ["source", "source paiement", "source/paiement", "source_paiement", "paiement", "payment"],
  commentaire: ["commentaire", "comment", "note", "notes"],
  gite_abbreviation: ["gite", "gîte", "abreviation", "abbreviation", "prefixe", "codegite"],
  frais_optionnels_montant: ["frais optionnels", "frais", "optional fees", "frais_montant"],
  frais_optionnels_libelle: ["frais libelle", "libelle frais", "fee label"],
  frais_optionnels_declares: ["declare", "declared", "frais declares", "statut declare"],
} as const;

type ImportFieldKey = keyof typeof importFieldAliases;

const IMPORT_REQUIRED_FIELDS = ["hote_nom", "date_entree", "date_sortie"] as const satisfies ImportFieldKey[];

const IMPORT_FIELD_LABELS: Record<ImportFieldKey, string> = {
  hote_nom: "Nom de l'hôte",
  telephone: "Téléphone",
  email: "Email",
  date_entree: "Date d'entrée",
  date_sortie: "Date de sortie",
  nb_adultes: "Nombre d'adultes",
  prix_par_nuit: "Prix par nuit",
  prix_total: "Prix total",
  source_paiement: "Source de paiement",
  commentaire: "Commentaire",
  gite_abbreviation: "Abréviation gîte",
  frais_optionnels_montant: "Montant options",
  frais_optionnels_libelle: "Libellé options",
  frais_optionnels_declares: "Options déclarées",
};

const resolveImportColumnMap = (
  rows: ImportRawRow[],
  requestedMap: Record<string, string> | undefined
): {
  detectedColumns: string[];
  appliedColumnMap: Partial<Record<ImportFieldKey, string>>;
  missingRequiredFields: ImportFieldKey[];
  issues: ImportIssue[];
} => {
  const detectedColumnsSet = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row.data)) {
      if (key) detectedColumnsSet.add(key);
    }
  }

  const detectedColumns = [...detectedColumnsSet].sort((left, right) => left.localeCompare(right));
  const appliedColumnMap: Partial<Record<ImportFieldKey, string>> = {};
  const issues: ImportIssue[] = [];

  for (const [rawField, rawColumn] of Object.entries(requestedMap ?? {})) {
    if (!(rawField in importFieldAliases)) continue;
    const field = rawField as ImportFieldKey;
    const normalizedColumn = normalizeTextKey(String(rawColumn));
    if (!normalizedColumn) continue;
    if (!detectedColumnsSet.has(normalizedColumn)) {
      issues.push({
        row: 0,
        message: `Colonne introuvable pour "${IMPORT_FIELD_LABELS[field]}": "${rawColumn}".`,
      });
      continue;
    }
    appliedColumnMap[field] = normalizedColumn;
  }

  for (const [field, aliases] of Object.entries(importFieldAliases) as [ImportFieldKey, readonly string[]][]) {
    if (appliedColumnMap[field]) continue;
    const detected = aliases.map((alias) => normalizeTextKey(alias)).find((alias) => detectedColumnsSet.has(alias));
    if (detected) {
      appliedColumnMap[field] = detected;
    }
  }

  const missingRequiredFields = IMPORT_REQUIRED_FIELDS.filter((field) => !appliedColumnMap[field]);
  for (const field of missingRequiredFields) {
    issues.push({
      row: 0,
      message: `Colonne manquante pour le champ obligatoire "${IMPORT_FIELD_LABELS[field]}".`,
    });
  }

  return { detectedColumns, appliedColumnMap, missingRequiredFields, issues };
};

const pickImportField = (
  row: Record<string, unknown>,
  field: ImportFieldKey,
  columnMap: Partial<Record<ImportFieldKey, string>>
) => {
  const mappedColumn = columnMap[field];
  if (mappedColumn) {
    return row[mappedColumn];
  }
  return pickRawField(row, [...importFieldAliases[field]]);
};

const parseImportRows = (
  rows: ImportRawRow[],
  options?: { columnMap?: Partial<Record<ImportFieldKey, string>> }
): { parsedRows: ParsedImportRow[]; issues: ImportIssue[] } => {
  const parsedRows: ParsedImportRow[] = [];
  const issues: ImportIssue[] = [];
  const columnMap = options?.columnMap ?? {};

  for (const row of rows) {
    const hoteRaw = pickImportField(row.data, "hote_nom", columnMap);
    const entreeRaw = pickImportField(row.data, "date_entree", columnMap);
    const sortieRaw = pickImportField(row.data, "date_sortie", columnMap);

    const hostNameRaw = String(hoteRaw ?? "").trim();
    const hote_nom = hostNameRaw || `Hote inconnu (ligne ${row.index})`;
    const date_entree = String(entreeRaw ?? "").trim();
    const date_sortie = String(sortieRaw ?? "").trim();

    if (!hostNameRaw) {
      issues.push({
        row: row.index,
        message: `Nom de l'hote manquant, remplace par "${hote_nom}".`,
        blocking: false,
      });
    }
    if (!date_entree || !date_sortie) {
      issues.push({ row: row.index, message: "Dates d'entrée/sortie manquantes." });
      continue;
    }

    let prix_par_nuit = parseMoney(pickImportField(row.data, "prix_par_nuit", columnMap));
    let prix_total = parseMoney(pickImportField(row.data, "prix_total", columnMap));
    if (prix_par_nuit === undefined && prix_total === undefined) {
      prix_par_nuit = 0;
      prix_total = 0;
      issues.push({
        row: row.index,
        message: "Prix par nuit et prix total manquants, remplaces par \"0\".",
        blocking: false,
      });
    }

    const rawSource = pickImportField(row.data, "source_paiement", columnMap);
    const sourceText = typeof rawSource === "string" ? rawSource.trim() : "";
    const normalizedSource = normalizeReservationSource(rawSource);
    let commentaire = String(pickImportField(row.data, "commentaire", columnMap) ?? "").trim() || null;
    const source_paiement = normalizedSource ?? DEFAULT_RESERVATION_SOURCE;

    if (sourceText.length > 0 && !normalizedSource) {
      const movedToComment = !commentaire;
      if (movedToComment) {
        commentaire = sourceText;
      }
      issues.push({
        row: row.index,
        message: movedToComment
          ? `Source "${sourceText}" non autorisee: remplacee par "${DEFAULT_RESERVATION_SOURCE}" et deplacee dans commentaire.`
          : `Source "${sourceText}" non autorisee: remplacee par "${DEFAULT_RESERVATION_SOURCE}".`,
        blocking: false,
      });
    }

    const parsed: ParsedImportRow = {
      rowNumber: row.index,
      hote_nom,
      telephone: String(pickImportField(row.data, "telephone", columnMap) ?? "").trim() || null,
      email: String(pickImportField(row.data, "email", columnMap) ?? "").trim() || null,
      date_entree,
      date_sortie,
      nb_adultes: parseInteger(pickImportField(row.data, "nb_adultes", columnMap), 0),
      prix_par_nuit,
      prix_total,
      source_paiement,
      commentaire,
      frais_optionnels_montant: parseMoney(pickImportField(row.data, "frais_optionnels_montant", columnMap)) ?? 0,
      frais_optionnels_libelle:
        String(pickImportField(row.data, "frais_optionnels_libelle", columnMap) ?? "").trim() || null,
      frais_optionnels_declares: parseBoolean(pickImportField(row.data, "frais_optionnels_declares", columnMap), false),
      gite_abbreviation:
        String(pickImportField(row.data, "gite_abbreviation", columnMap) ?? "").trim().toUpperCase() || null,
    };

    parsedRows.push(parsed);
  }

  return { parsedRows, issues };
};

const parseImportContent = (payload: z.infer<typeof importPayloadSchema>) => {
  const parsedRaw = payload.format === "csv" ? parseCsvRows(payload.content, payload.delimiter) : parseJsonRows(payload.content);
  const { detectedColumns, appliedColumnMap, missingRequiredFields, issues: mappingIssues } = resolveImportColumnMap(
    parsedRaw.rows,
    payload.column_map
  );
  const { parsedRows, issues } = parseImportRows(parsedRaw.rows, { columnMap: appliedColumnMap });

  return {
    parsedRows,
    issues: [...mappingIssues, ...issues],
    detectedColumns,
    columnLabels: parsedRaw.columnLabels,
    appliedColumnMap,
    missingRequiredFields,
  };
};

router.get("/years", async (_req, res, next) => {
  try {
    const rows = await prisma.reservation.findMany({
      select: { date_entree: true, date_sortie: true },
    });

    const years = new Set<number>();
    for (const row of rows) {
      for (const value of [row.date_entree, row.date_sortie]) {
        const parsed = new Date(value);
        if (!Number.isNaN(parsed.getTime())) {
          years.add(parsed.getUTCFullYear());
        }
      }
    }

    res.json([...years].sort((a, b) => b - a));
  } catch (err) {
    next(err);
  }
});

router.get("/recent-imports/count", async (_req, res, next) => {
  try {
    const now = new Date();
    const rows = await prisma.reservation.findMany({
      where: recentReservationImportsWhere(now),
      select: {
        id: true, stay_group_id: true, gite_id: true, origin_system: true, origin_reference: true,
        airbnb_url: true, date_entree: true, date_sortie: true,
      },
    });
    const duplicateIds = await findIcalChangeDuplicateIds(rows);
    const count = new Set(rows.filter((row) => !duplicateIds.has(row.id)).map((row) => row.stay_group_id || row.id)).size;
    res.json({ count, since: new Date(+now - RECENT_IMPORTED_RESERVATION_WINDOW_MS).toISOString() });
  } catch (err) {
    next(err);
  }
});

router.get("/airbnb-calendar-refresh/:jobId", async (req, res, next) => {
  try {
    const status = getAirbnbCalendarRefreshJobStatus(req.params.jobId);
    if (!status) {
      return res.status(404).json({ error: "Job de rafraîchissement Airbnb introuvable." });
    }

    return res.json(status);
  } catch (err) {
    next(err);
  }
});

router.get("/invoice-options", async (_req, res, next) => {
  try {
    const select = {
      id: true,
      gite_id: true,
      stay_group_id: true,
      hote_nom: true,
      adresse: true,
      telephone: true,
      email: true,
      date_entree: true,
      date_sortie: true,
      nb_nuits: true,
      nb_adultes: true,
      nb_enfants_2_17: true,
      prix_par_nuit: true,
      prix_total: true,
      remise_montant: true,
      frais_optionnels_montant: true,
      frais_optionnels_libelle: true,
      options: true,
      createdAt: true,
      gite: { select: reservationGiteSelect },
    } as const;
    const reservations = await prisma.reservation.findMany({
      select,
      orderBy: [{ date_entree: "desc" }, { createdAt: "desc" }],
    });
    const grouped = await coalesceGroupedReservationRows(reservations, { select });
    res.json(grouped.map((reservation) => {
      const hydrated = hydrateReservation(reservation);
      return {
        id: hydrated.id,
        gite_id: hydrated.gite_id,
        hote_nom: hydrated.hote_nom,
        adresse: hydrated.adresse,
        telephone: hydrated.telephone,
        email: hydrated.email,
        date_entree: hydrated.date_entree,
        date_sortie: hydrated.date_sortie,
        nb_nuits: hydrated.nb_nuits,
        nb_adultes: hydrated.nb_adultes,
        nb_enfants_2_17: hydrated.nb_enfants_2_17,
        prix_par_nuit: hydrated.prix_par_nuit,
        prix_total: hydrated.prix_total,
        remise_montant: hydrated.remise_montant,
        frais_optionnels_montant: hydrated.frais_optionnels_montant,
        frais_optionnels_libelle: hydrated.frais_optionnels_libelle,
        options: hydrated.options,
        gite: hydrated.gite,
      };
    }));
  } catch (err) {
    next(err);
  }
});

router.get("/", async (req, res, next) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const includeLiveEnergy = req.query.includeLiveEnergy === "1" || req.query.includeLiveEnergy === "true";
    const filter = getReservationListFilter(req.query.filter, req.query.recentImports);
    const where = buildReservationListWhere(req.query as Record<string, unknown>, filter);

    const reservations = await prisma.reservation.findMany({
      where,
      include: {
        gite: { select: reservationGiteSelect },
        placeholder: { select: reservationPlaceholderSelect },
      },
      orderBy: filter === "recent"
        ? [{ createdAt: "desc" }, { id: "asc" }]
        : [{ date_entree: "asc" }, { createdAt: "asc" }],
    });

    const candidates = filter === "needs-review"
      ? reservations.filter((reservation) => hasIcalToVerifyMarker(reservation.commentaire))
      : reservations;
    const filtered = q
      ? candidates.filter((reservation) => {
          const entree = formatDateFr(reservation.date_entree).toLowerCase();
          const sortie = formatDateFr(reservation.date_sortie).toLowerCase();
          const source = (reservation.source_paiement ?? "").toLowerCase();
          const commentaire = (reservation.commentaire ?? "").toLowerCase();
          const telephone = (reservation.telephone ?? "").toLowerCase();
          const email = (reservation.email ?? "").toLowerCase();
          return (
            entree.includes(q) ||
            sortie.includes(q) ||
            reservation.hote_nom.toLowerCase().includes(q) ||
            telephone.includes(q) ||
            email.includes(q) ||
            source.includes(q) ||
            commentaire.includes(q)
          );
        })
      : candidates;

    const recentCutoff = Date.now() - RECENT_IMPORTED_RESERVATION_WINDOW_MS;
    const recentRows = filter === "recent" ? filtered : filtered.filter((row) => +row.createdAt >= recentCutoff);
    const duplicateIds = await findIcalChangeDuplicateIds(recentRows);
    const visible = filter === "recent" ? filtered.filter((row) => !duplicateIds.has(row.id)) : filtered;
    const coalescedReservations = await coalesceGroupedReservationRows(visible, {
      include: {
        gite: { select: reservationGiteSelect },
        placeholder: { select: reservationPlaceholderSelect },
      },
    });
    const matchingReservations = filter === "unassigned"
      ? coalescedReservations.filter((reservation) => !reservation.gite_id)
      : coalescedReservations;
    const hydratedReservations = await attachLinkedContractsToReservations(matchingReservations.map(hydrateReservation));
    const smartlifeConfig = includeLiveEnergy
      ? readSmartlifeAutomationConfig(
          buildDefaultSmartlifeAutomationConfig(),
        )
      : null;
    const liveEnergyByReservationId =
      smartlifeConfig && hasSmartlifeCredentials(smartlifeConfig)
        ? await loadLiveReservationEnergySummaries(
            smartlifeConfig,
            hydratedReservations,
          )
        : new Map();

    res.json(
      hydratedReservations.map((reservation) => ({
        ...reservation,
        ...(duplicateIds.has(reservation.id) ? { is_ical_change_duplicate: true } : {}),
        ...(liveEnergyByReservationId.get(reservation.id) ?? {}),
      })),
    );
  } catch (err) {
    next(err);
  }
});

router.get("/live-energy", async (req, res, next) => {
  try {
    const smartlifeConfig = readSmartlifeAutomationConfig(
      buildDefaultSmartlifeAutomationConfig(),
    );
    if (!hasSmartlifeCredentials(smartlifeConfig)) {
      return res.json({});
    }

    const reservations = await prisma.reservation.findMany({
      where: buildReservationListWhere(req.query as Record<string, unknown>),
      select: {
        id: true,
        energy_tracking: true,
        gite: {
          select: {
            electricity_price_per_kwh: true,
          },
        },
      },
    });
    const liveEnergyByReservationId = await loadLiveReservationEnergySummaries(
      smartlifeConfig,
      reservations,
    );

    return res.json(Object.fromEntries(liveEnergyByReservationId.entries()));
  } catch (err) {
    next(err);
  }
});

router.get("/calendar", async (req, res, next) => {
  try {
    const yearRaw = typeof req.query.year === "string" ? Number.parseInt(req.query.year, 10) : Number.NaN;
    if (!Number.isInteger(yearRaw) || yearRaw < 2000 || yearRaw > 2100) {
      return res.status(400).json({ error: "Paramètre year invalide." });
    }

    const year = yearRaw;
    const hasStartMonth = req.query.startMonth !== undefined;
    const startMonth = typeof req.query.startMonth === "string" ? Number(req.query.startMonth) : 1;
    if (hasStartMonth && (typeof req.query.startMonth !== "string" || !Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12)) {
      return res.status(400).json({ error: "Paramètre startMonth invalide." });
    }
    const monthsRaw = typeof req.query.months === "string" ? Number.parseInt(req.query.months, 10) : 12;
    const months = Number.isInteger(monthsRaw) ? Math.min(Math.max(monthsRaw, hasStartMonth ? 1 : 12), 18) : 12;
    const from = makeUtcDate(year, startMonth, 1);
    const to = new Date(Date.UTC(year, startMonth - 1 + months, 1));

    const [gites, reservationRows, bookingOptions] = await Promise.all([
      prisma.gite.findMany({
        select: {
          id: true,
          nom: true,
          prefixe_contrat: true,
          ordre: true,
          ...giteAvailabilityLinkSelect,
          ...giteCompositionSelect,
        },
        orderBy: [{ ordre: "asc" }, { nom: "asc" }],
      }),
      prisma.reservation.findMany({
        where: {
          gite_id: { not: null },
          date_entree: { lt: to },
          date_sortie: { gt: from },
        },
        select: calendarReservationSelect,
        orderBy: [{ date_entree: "asc" }, { createdAt: "asc" }],
      }),
      prisma.bookingRequest.findMany({
        where: { status: "option", hold_expires_at: { gt: new Date() }, date_entree: { lt: to }, date_sortie: { gt: from } },
        select: { id: true, gite_id: true, hote_nom: true, date_entree: true, date_sortie: true, nb_nuits: true, nb_adultes: true, hold_expires_at: true, options: true },
      }),
    ]);

    const coalescedReservationRows = await coalesceGroupedReservationRows(reservationRows, {
      select: calendarReservationSelect,
    });
    const reservationIds = coalescedReservationRows.map((reservation) => reservation.id);
    const stayGroupIds = [
      ...new Set(
        coalescedReservationRows
          .map((reservation) => (typeof reservation.stay_group_id === "string" ? reservation.stay_group_id.trim() : ""))
          .filter(Boolean),
      ),
    ];
    const groupedReservationRows =
      stayGroupIds.length > 0
        ? await prisma.reservation.findMany({
            where: { stay_group_id: { in: stayGroupIds } },
            select: { id: true, stay_group_id: true },
          })
        : [];
    const reservationGroupById = new Map<string, string>();
    for (const row of groupedReservationRows) {
      if (row.stay_group_id) reservationGroupById.set(row.id, row.stay_group_id);
    }
    for (const reservation of coalescedReservationRows) {
      if (reservation.stay_group_id) {
        reservationGroupById.set(reservation.id, reservation.stay_group_id);
      }
    }
    const contractLookupReservationIds = [
      ...new Set([...reservationIds, ...groupedReservationRows.map((reservation) => reservation.id)]),
    ];
    const linkedContracts =
      contractLookupReservationIds.length > 0
        ? await prisma.contrat.findMany({
            where: {
              reservation_id: {
                in: contractLookupReservationIds,
              },
            },
            select: {
              reservation_id: true,
            },
          })
        : [];
    const reservationIdsWithLinkedContract = new Set(
      linkedContracts
        .map((contract) => contract.reservation_id)
        .filter((reservationId): reservationId is string => Boolean(reservationId))
    );
    const stayGroupIdsWithLinkedContract = new Set(
      linkedContracts
        .map((contract) => (contract.reservation_id ? reservationGroupById.get(contract.reservation_id) : null))
        .filter((stayGroupId): stayGroupId is string => Boolean(stayGroupId))
    );

    const linkedIds = buildAvailabilityLinksByGite(gites);
    return res.json({
      year,
      gites: gites.map(({ id, nom, prefixe_contrat, ordre }) => ({
        id, nom, prefixe_contrat, ordre,
        linked_gite_ids: [...(linkedIds.get(id) ?? [])],
      })),
      reservations: coalescedReservationRows.map(({ options, ...reservation }) => ({
        ...reservation,
        options: getCalendarServiceOptions(options),
        has_linked_contract:
          reservationIdsWithLinkedContract.has(reservation.id) ||
          (reservation.stay_group_id ? stayGroupIdsWithLinkedContract.has(reservation.stay_group_id) : false),
      })),
      booking_options: bookingOptions.map(({ options, ...booking }) => ({
        ...booking,
        options: getCalendarServiceOptions(options),
      })),
      source_colors: await readBookingSourceColors(),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/monthly-energy", async (req, res, next) => {
  try {
    const year = typeof req.query.year === "string" ? Number(req.query.year) : NaN;
    const month = typeof req.query.month === "string" ? Number(req.query.month) : NaN;
    const giteId = typeof req.query.giteId === "string" ? req.query.giteId.trim() : "";

    if (!Number.isFinite(year) || year <= 0) {
      return res.status(400).json({ error: "Paramètre year invalide." });
    }

    const smartlifeConfig = readSmartlifeAutomationConfig(
      buildDefaultSmartlifeAutomationConfig(),
    );
    const summaries = await getGiteMonthlyEnergySummaries({
      year: Number(year),
      month: Number.isFinite(month) && month >= 1 && month <= 12 ? Number(month) : null,
      gite_id: giteId || null,
      config: hasSmartlifeCredentials(smartlifeConfig) ? smartlifeConfig : null,
    });

    return res.json(summaries);
  } catch (err) {
    next(err);
  }
});

router.get("/monthly-energy/eligible-gites", async (_req, res, next) => {
  try {
    const smartlifeConfig = readSmartlifeAutomationConfig(
      buildDefaultSmartlifeAutomationConfig(),
    );
    if (!hasSmartlifeCredentials(smartlifeConfig)) {
      return res.json([] as string[]);
    }

    return res.json(getEnabledMonthlyEnergyGiteIds(smartlifeConfig));
  } catch (err) {
    next(err);
  }
});

router.post("/monthly-energy/start", async (req, res, next) => {
  try {
    const smartlifeConfig = readSmartlifeAutomationConfig(
      buildDefaultSmartlifeAutomationConfig(),
    );
    if (!hasSmartlifeCredentials(smartlifeConfig)) {
      return res.status(400).json({
        error: "Le suivi Smart Life n'est pas configuré.",
      });
    }

    const payload = monthlyEnergyStartSchema.parse(req.body);
    const result = await startSmartlifeCurrentMonthForGite(smartlifeConfig, {
      gite_id: payload.gite_id,
    });

    return res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/prefill/:id", async (req, res, next) => {
  try {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.params.id },
      include: {
        gite: {
          select: {
            ...reservationGiteSelect,
            heure_arrivee_defaut: true,
            heure_depart_defaut: true,
          },
        },
        placeholder: { select: reservationPlaceholderSelect },
      },
    });
    if (!reservation) return res.status(404).json({ error: "Réservation introuvable" });

    if (!reservation.gite_id) {
      return res.status(400).json({ error: "La réservation doit être associée à un gîte pour préremplir un document." });
    }

    const groupedRows = await loadGroupedStayRows(reservation);
    const groupedReservation = buildGroupedStayReservation(groupedRows) ?? reservation;
    return res.json(await hydrateReservationWithLinkedContract(groupedReservation));
  } catch (err) {
    next(err);
  }
});

router.get("/placeholders", async (_req, res, next) => {
  try {
    const placeholders = await prisma.reservationPlaceholder.findMany({
      where: {
        reservations: {
          some: {},
        },
      },
      include: {
        _count: { select: { reservations: true } },
      },
      orderBy: { abbreviation: "asc" },
    });

    res.json(
      placeholders.map((placeholder) => ({
        id: placeholder.id,
        abbreviation: placeholder.abbreviation,
        label: placeholder.label,
        reservations_count: placeholder._count.reservations,
      }))
    );
  } catch (err) {
    next(err);
  }
});

router.use("/:id/payments", reservationPaymentsRouter);
router.use("/:id/reporting-allocation", reportAllocationRouter);
router.use(reservationInterventionsRouter);
router.patch("/:id/booking-source", async (req, res, next) => {
  try {
    const { booking_source } = z.object({ booking_source: z.string().trim().min(1).max(100) }).strict().parse(req.body);
    res.json(await setReservationBookingSource(req.params.id, booking_source));
  } catch (error) { next(error); }
});

router.get("/:id", async (req, res, next) => {
  try {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.params.id },
      include: {
        gite: { select: reservationGiteSelect },
        placeholder: { select: reservationPlaceholderSelect },
      },
    });

    if (!reservation) {
      return res.status(404).json({ error: "Réservation introuvable" });
    }

    return res.json(await hydrateReservationWithLinkedContract(reservation, reservationDocumentAccess(req, res.locals?.authenticatedAppUser)));
  } catch (err) {
    next(err);
  }
});

router.patch("/:id/ical-verification", async (req, res, next) => {
  const conflict = new Error("Le commentaire a changé. Réessayez pour vérifier la version actuelle.");
  try {
    const select = { id: true, stay_group_id: true, commentaire: true } as const;
    const result = await prisma.$transaction(async (tx) => {
      const reservation = await tx.reservation.findUnique({ where: { id: req.params.id }, select });
      if (!reservation) return null;

      const rows = reservation.stay_group_id
        ? await tx.reservation.findMany({ where: { stay_group_id: reservation.stay_group_id }, select })
        : [reservation];
      const current = rows.find((row) => row.id === reservation.id);
      if (!current) throw conflict;
      let commentaire = current.commentaire;
      for (const row of rows) {
        if (!hasIcalToVerifyMarker(row.commentaire)) continue;
        const cleaned = stripIcalToVerifyMarker(row.commentaire) || null;
        const updated = await tx.reservation.updateMany({
          where: { id: row.id, commentaire: row.commentaire },
          data: { commentaire: cleaned },
        });
        if (!updated.count) throw conflict;
        if (row.id === reservation.id) commentaire = cleaned;
      }
      return { commentaire };
    });

    if (!result) return res.status(404).json({ error: "Réservation introuvable" });
    return res.json(result);
  } catch (error) {
    if (error === conflict) return res.status(409).json({ error: conflict.message });
    next(error);
  }
});

router.patch("/:id/source", async (req, res, next) => {
  try {
    const existing = await prisma.reservation.findUnique({
      where: { id: req.params.id },
      select: { id: true, stay_group_id: true },
    });
    if (!existing) {
      return res.status(404).json({ error: "Réservation introuvable" });
    }

    const payload = reservationSourcePayloadSchema.parse(req.body);
    const source_paiement = resolveReservationSource(payload.source_paiement, { strict: true });
    await prisma.reservation.updateMany({
      where: existing.stay_group_id
        ? { stay_group_id: existing.stay_group_id }
        : { id: existing.id },
      data: { source_paiement },
    });

    const updated = await prisma.reservation.findUnique({
      where: { id: existing.id },
      include: {
        gite: { select: reservationGiteSelect },
        placeholder: { select: reservationPlaceholderSelect },
      },
    });
    if (!updated) {
      return res.status(404).json({ error: "Réservation introuvable" });
    }

    return res.json(await hydrateReservationWithLinkedContract(updated));
  } catch (err) {
    next(err);
  }
});

const reservationEmailSchema = z.object({
  recipient: z.string().trim().email(),
  subject: z.string().trim().min(1).max(200).refine((value) => !/[\r\n]/.test(value), "Sujet invalide"),
  body: z.string().trim().min(1).max(20000),
});

router.post("/:id/send-email", async (req, res, next) => {
  try {
    const message = reservationEmailSchema.parse(req.body);
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.params.id },
      select: { id: true, gite: { select: { id: true, nom: true, email: true } } },
    });
    if (!reservation) return res.status(404).json({ error: "Réservation introuvable" });

    const { branding } = await resolveEmailPresentation(reservation.gite);
    await sendSmtpMail({
      to: message.recipient,
      subject: message.subject,
      text: message.body,
      html: renderEmailPresentation({ subject: message.subject, text: message.body, branding }),
      replyTo: reservation.gite?.email?.trim() || env.SMTP_REPLY_TO?.trim() || undefined,
    });
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/energy/start", async (req, res, next) => {
  try {
    const smartlifeConfig = readSmartlifeAutomationConfig(
      buildDefaultSmartlifeAutomationConfig(),
    );
    if (!hasSmartlifeCredentials(smartlifeConfig)) {
      return res.status(400).json({
        error: "Le suivi Smart Life n'est pas configuré.",
      });
    }

    const targetReservation = await prisma.reservation.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        stay_group_id: true,
      },
    });
    if (!targetReservation) {
      return res.status(404).json({ error: "Réservation introuvable" });
    }

    const result = await startManualReservationEnergyTracking(
      smartlifeConfig,
      targetReservation.id,
    );
    const stayGroupId = targetReservation.stay_group_id ?? targetReservation.id;
    const reservations = await prisma.reservation.findMany({
      where: {
        OR: [{ id: targetReservation.id }, { stay_group_id: stayGroupId }],
      },
      include: {
        gite: { select: reservationGiteSelect },
        placeholder: { select: reservationPlaceholderSelect },
      },
      orderBy: [{ date_entree: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });

    const hydratedReservations = reservations.map(hydrateReservation);
    const liveEnergyByReservationId = await loadLiveReservationEnergySummaries(
      smartlifeConfig,
      hydratedReservations,
    );

    return res.json({
      updated_reservations: hydratedReservations.map((reservation) => ({
        ...reservation,
        ...(liveEnergyByReservationId.get(reservation.id) ?? {}),
      })),
      messages: result.messages,
      errors: result.errors,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const payload = reservationPayloadSchema.parse(req.body);
    const association = normalizeAssociation(payload);
    const taxSettings = await ensureAssociationExists(association);
    const collection = await readTouristTaxCollectionSettings();
    const taxSource = getBookingSource(payload);
    if (!payload.options.tourist_tax && taxSettings) payload.options.tourist_tax = createTouristTaxStayForSource(taxSettings, taxSource, collection);
    else if (payload.options.tourist_tax) {
      const tax = payload.options.tourist_tax;
      payload.options.tourist_tax = applyTouristTaxCollection(tax.collector === "unknown" && !tax.collector_mode ? { ...tax, collector_mode: "automatic", price_mode: tax.price_mode ?? "automatic", gite_price_included: taxSettings?.included ?? tax.settings.included } : tax, taxSource, collection);
    }
    const prepared = buildReservationSegmentRecords(
      payload,
      association,
      buildReservationOriginData({ originSystem: "app", exportToIcal: true }),
      crypto.randomUUID(),
    );
    const outcome = await prisma.$transaction(async (tx) => {
      if (association.gite_id) await lockBookingGite(tx, association.gite_id);
      const conflictById = new Map();
      for (const { segment } of prepared.records) {
        const conflicts = await findConflicts({ association, dateEntree: segment.dateEntree, dateSortie: segment.dateSortie }, tx);
        for (const conflict of conflicts) conflictById.set(conflict.id, conflict);
        if (association.gite_id) {
          await assertNoContractOption(tx, association.gite_id, segment.dateEntree, segment.dateSortie);
        }
      }
      if (conflictById.size > 0) return { conflicts: [...conflictById.values()] };

      const created = await Promise.all(prepared.records.map(({ data }) => tx.reservation.create({
        data,
        include: {
          gite: { select: { id: true, nom: true, prefixe_contrat: true, ordre: true } },
          placeholder: { select: { id: true, abbreviation: true, label: true } },
        },
      })));
      return { created };
    });
    if (outcome.conflicts) return res.status(409).json(buildConflictPayload(outcome.conflicts, association.gite_id));
    const createdReservations = outcome.created;

    const hydratedCreated = await attachLinkedContractsToReservations(
      createdReservations.map(hydrateReservation),
    );
    const airbnbCalendarRefresh = await buildAirbnbCalendarRefreshCreateResult(association);
    if (hydratedCreated.length > 1) {
      return res.status(201).json({
        ...hydratedCreated[0],
        created_reservations: hydratedCreated,
        airbnb_calendar_refresh: airbnbCalendarRefresh,
      });
    }

    return res.status(201).json({
      ...hydratedCreated[0],
      airbnb_calendar_refresh: airbnbCalendarRefresh,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/integrations/what-today", requireIntegrationToken, async (req, res, next) => {
  try {
    const payload = integrationReservationBatchSchema.parse(req.body);
    const seenOriginReferences = new Set<string>();
    const results: any[] = [];
    let createdCount = 0;
    let updatedCount = 0;

    for (const item of payload.reservations) {
      if (seenOriginReferences.has(item.origin_reference)) {
        return res.status(400).json({ error: `Référence externe dupliquée: ${item.origin_reference}` });
      }
      seenOriginReferences.add(item.origin_reference);

      const association = normalizeAssociation(item);
      await ensureAssociationExists(association);
      const existingRows = await loadIntegratedReservationRows(item.origin_reference);
      const outcome = await syncIntegratedReservationRows({
        payload: item,
        association,
        existingRows,
      });

      if (outcome.conflict) {
        return res.status(409).json({
          ...outcome.conflict,
          origin_reference: item.origin_reference,
        });
      }

      createdCount += outcome.createdCount;
      updatedCount += outcome.updatedCount;
      results.push(...(outcome.reservations ?? []).map(hydrateReservation));
    }

    return res.status(200).json({
      created_count: createdCount,
      updated_count: updatedCount,
      reservations: results,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/split", async (req, res, next) => {
  try {
    const existing = await prisma.reservation.findUnique({
      where: { id: req.params.id },
      include: {
        gite: { select: { id: true, nom: true, prefixe_contrat: true, ordre: true } },
        placeholder: { select: { id: true, abbreviation: true, label: true } },
      },
    });
    if (!existing) return res.status(404).json({ error: "Réservation introuvable" });

    if (!existing.gite_id && !existing.placeholder_id) {
      return res.status(400).json({ error: "La réservation ne peut pas être scindée sans gîte ou placeholder." });
    }

    if (existing.payments_managed || await hasRecordedPayments(existing.id)) {
      return res.status(409).json({ error: "Ce séjour contient des règlements. Conservez-le en une seule réservation pour préserver son historique." });
    }
    const segments = splitReservationByMonth(existing.date_entree, existing.date_sortie);
    if (segments.length <= 1) {
      return res.status(400).json({ error: "La réservation ne chevauche pas plusieurs mois." });
    }

    const association: ReservationAssociation = {
      gite_id: existing.gite_id ?? null,
      placeholder_id: existing.placeholder_id ?? null,
    };

    const conflictById = new Map<string, any>();
    for (const segment of segments) {
      const conflicts = await findConflicts({
        association,
        dateEntree: segment.dateEntree,
        dateSortie: segment.dateSortie,
        excludeId: existing.id,
      });
      for (const conflict of conflicts) {
        conflictById.set(conflict.id, conflict);
      }
    }

    if (conflictById.size > 0) {
      return res.status(409).json(buildConflictPayload([...conflictById.values()], association.gite_id));
    }

    const priceTotalsBySegment = allocateAmountByNights(toNumber(existing.prix_total), segments);
    const optionalFeesBySegment = allocateAmountByNights(toNumber(existing.frais_optionnels_montant), segments);
    const encodedOptions = encodeJsonField(fromJsonString<OptionsInput>(existing.options, {}));

    const createdReservations = await prisma.$transaction(async (tx) => {
      const created: any[] = [];
      for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index];
        const prixTotal = priceTotalsBySegment[index] ?? 0;
        const prixParNuit = segment.nbNuits > 0 ? round2(prixTotal / segment.nbNuits) : 0;

        const createdReservation = await tx.reservation.create({
          data: {
            gite_id: association.gite_id,
            stay_group_id: existing.stay_group_id ?? existing.id,
            placeholder_id: association.placeholder_id,
            origin_system: existing.origin_system,
            origin_reference: existing.origin_reference,
            export_to_ical: existing.export_to_ical,
            airbnb_url: existing.airbnb_url,
            hote_nom: existing.hote_nom,
            adresse: existing.adresse,
            telephone: existing.telephone,
            email: existing.email,
            date_entree: segment.dateEntree,
            date_sortie: segment.dateSortie,
            nb_nuits: segment.nbNuits,
            nb_adultes: existing.nb_adultes,
            nb_enfants_2_17: existing.nb_enfants_2_17 ?? 0,
            prix_par_nuit: prixParNuit,
            prix_total: prixTotal,
            booking_source: existing.booking_source,
            source_paiement: existing.source_paiement,
            commentaire: existing.commentaire,
            remise_montant: 0,
            commission_channel_mode: "euro",
            commission_channel_value: 0,
            frais_optionnels_montant: optionalFeesBySegment[index] ?? 0,
            frais_optionnels_libelle: existing.frais_optionnels_libelle,
            frais_optionnels_declares: existing.frais_optionnels_declares,
            options: encodedOptions,
          },
          include: {
            gite: { select: { id: true, nom: true, prefixe_contrat: true, ordre: true } },
            placeholder: { select: { id: true, abbreviation: true, label: true } },
          },
        });

        created.push(createdReservation);
      }

      const firstCreatedId = created[0]?.id ?? null;
      if (firstCreatedId) {
        await tx.contrat.updateMany({
          where: { reservation_id: existing.id },
          data: { reservation_id: firstCreatedId },
        });
        await tx.facture.updateMany({
          where: { reservation_id: existing.id },
          data: { reservation_id: firstCreatedId },
        });
        await moveInterventionHoursToSegments(tx, existing.id, created);
      }

      await tx.reservation.delete({
        where: { id: existing.id },
      });

      return created;
    });

    const hydratedCreated = await attachLinkedContractsToReservations(
      createdReservations.map(hydrateReservation),
    );
    return res.status(201).json({
      ...hydratedCreated[0],
      created_reservations: hydratedCreated,
    });
  } catch (err) {
    next(err);
  }
});

router.put("/:id", async (req, res, next) => {
  try {
    const documentAccess = reservationDocumentAccess(req, res.locals?.authenticatedAppUser);
    const existing = await prisma.reservation.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Réservation introuvable" });

    const payload = reservationPayloadSchema.parse(req.body);
    const savedTax = fromJsonString<OptionsInput>(existing.options, {}).tourist_tax;
    if (!payload.options.tourist_tax && savedTax) payload.options.tourist_tax = savedTax;

    const association = normalizeAssociation(payload);
    const targetTaxSettings = await ensureAssociationExists(association);
    const collection = await readTouristTaxCollectionSettings();
    const taxSource = getBookingSource({ booking_source: payload.booking_source ?? existing.booking_source, source_paiement: payload.source_paiement ?? existing.source_paiement });
    if (association.gite_id !== existing.gite_id) payload.options.tourist_tax = targetTaxSettings ? createTouristTaxStayForSource(targetTaxSettings, taxSource, collection) : undefined;
    else if (payload.options.tourist_tax) payload.options.tourist_tax = applyTouristTaxCollection(payload.options.tourist_tax, taxSource, collection);
    const source_paiement = resolveReservationSource(payload.source_paiement === undefined ? existing.source_paiement : payload.source_paiement, { strict: true });

    const computed = computeReservationFields(payload);
    const existingGroupRows = existing.stay_group_id
      ? await prisma.reservation.findMany({
          where: { stay_group_id: existing.stay_group_id },
          select: { id: true, payments_managed: true },
        })
      : [{ id: existing.id }];
    const existingGroupIds = existingGroupRows.map((row) => row.id);
    const shouldUpdateLinkedContractDepartureTime = shouldApplyLateCheckoutDepartureTime(
      existing.options,
      payload.options,
    );

    const outcome = await prisma.$transaction(async (tx) => {
      if (association.gite_id && (association.gite_id !== existing.gite_id ||
          +computed.dateEntree !== +existing.date_entree || +computed.dateSortie !== +existing.date_sortie)) {
        await lockBookingGite(tx, association.gite_id);
        await assertNoContractOption(tx, association.gite_id, computed.dateEntree, computed.dateSortie);
      }
      const conflicts = await findConflicts({
        association,
        dateEntree: computed.dateEntree,
        dateSortie: computed.dateSortie,
        excludeIds: existingGroupIds,
      }, tx);
      if (conflicts.length > 0) return { conflicts };
      const updatedReservation = await tx.reservation.update({
        where: { id: existing.id },
        data: {
          gite_id: association.gite_id,
          stay_group_id: existing.stay_group_id ?? existing.id,
          placeholder_id: association.placeholder_id,
          airbnb_url: payload.airbnb_url !== undefined ? payload.airbnb_url ?? null : existing.airbnb_url,
          hote_nom: payload.hote_nom,
          telephone: payload.telephone ?? null,
          email: payload.email ?? null,
          date_entree: computed.dateEntree,
          date_sortie: computed.dateSortie,
          nb_nuits: computed.nbNuits,
          nb_adultes: payload.nb_adultes,
          nb_enfants_2_17: payload.nb_enfants_2_17 ?? 0,
          prix_par_nuit: computed.prixParNuit,
          prix_total: computed.prixTotal,
          booking_source: payload.booking_source ?? existing.booking_source,
          payments_managed: existingGroupRows.some((row: any) => row.payments_managed) || existing.payments_managed,
          source_paiement,
          commentaire: payload.commentaire ?? null,
          remise_montant: 0,
          commission_channel_mode: "euro",
          commission_channel_value: 0,
          frais_optionnels_montant: round2(payload.frais_optionnels_montant ?? 0),
          frais_optionnels_libelle: payload.frais_optionnels_libelle ?? null,
          frais_optionnels_declares: payload.frais_optionnels_declares ?? false,
          options: encodeJsonField(payload.options ?? {}),
        },
        include: {
          gite: { select: { id: true, nom: true, prefixe_contrat: true, ordre: true } },
          placeholder: { select: { id: true, abbreviation: true, label: true } },
        },
      });

      if (shouldUpdateLinkedContractDepartureTime) {
        const latestLinkedContract = await tx.contrat.findFirst({
          where: { reservation_id: existing.id },
          select: { id: true },
          orderBy: [{ date_creation: "desc" }, { id: "desc" }],
        });
        if (latestLinkedContract) {
          await tx.contrat.update({
            where: { id: latestLinkedContract.id },
            data: { heure_depart: LATE_CHECKOUT_DEPARTURE_TIME },
          });
        }
      }

      const siblingIds = existingGroupIds.filter((id) => id !== existing.id);
      if (siblingIds.length > 0) {
        await tx.contrat.updateMany({
          where: { reservation_id: { in: siblingIds } },
          data: { reservation_id: existing.id },
        });
        await tx.facture.updateMany({
          where: { reservation_id: { in: siblingIds } },
          data: { reservation_id: existing.id },
        });
        await moveRecordedPayments(siblingIds, existing.id, tx);
        await tx.reservation.deleteMany({
          where: { id: { in: siblingIds } },
        });
      }

      return { reservation: updatedReservation };
    });

    if (outcome.conflicts) return res.status(409).json(buildConflictPayload(outcome.conflicts, association.gite_id));
    return res.json(await hydrateReservationWithLinkedContract(outcome.reservation, documentAccess));
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const deleted = await prisma.$transaction(async (tx) => {
      const existing = await tx.reservation.findUnique({
        where: { id: req.params.id },
        select: { id: true, stay_group_id: true },
      });
      if (!existing) return false;

      await assertReservationPaymentsDeletable(existing.id, tx);
      if (existing.stay_group_id) {
        const where = { stay_group_id: existing.stay_group_id };
        const stays = await tx.reservation.findMany({ where });
        const result = await tx.reservation.deleteMany({ where });
        if (!result.count) return false;
        await recordDeletedExportedDirectStays(tx, stays);
      } else {
        const stay = await tx.reservation.delete({ where: { id: existing.id } });
        await recordDeletedExportedDirectStays(tx, [stay]);
      }
      return true;
    });
    if (!deleted) return res.status(404).json({ error: "Réservation introuvable" });
    return res.status(204).end();
  } catch (err) {
    next(err);
  }
});

router.post("/placeholders/:id/assign", async (req, res, next) => {
  try {
    const placeholderId = req.params.id;
    const { gite_id } = assignPlaceholderSchema.parse(req.body);

    const [gite, placeholder, placeholderReservations, targetReservations] = await Promise.all([
      prisma.gite.findUnique({ where: { id: gite_id }, select: { id: true, nom: true } }),
      prisma.reservationPlaceholder.findUnique({ where: { id: placeholderId } }),
      prisma.reservation.findMany({
        where: { placeholder_id: placeholderId },
        orderBy: { date_entree: "asc" },
      }),
      prisma.reservation.findMany({
        where: blockingGiteWhere(gite_id),
        orderBy: { date_entree: "asc" },
      }),
    ]);

    if (!gite) return res.status(404).json({ error: "Gîte introuvable" });
    if (!placeholder) return res.status(404).json({ error: "Placeholder introuvable" });

    const conflicts: any[] = [];
    const duplicatePairs: Array<{ moved: any; existing: any }> = [];
    const reservationsToMove: string[] = [];
    const duplicatesToDelete: string[] = [];

    for (const moved of placeholderReservations) {
      const overlapping = targetReservations.filter(
        (existing) => existing.date_entree < moved.date_sortie && existing.date_sortie > moved.date_entree
      );
      if (overlapping.length === 0) {
        reservationsToMove.push(moved.id);
        continue;
      }

      const isTargetDuplicate = (existing: typeof moved) =>
        existing.gite_id === gite_id && isSameStayIdentity(existing, moved);
      const exactDuplicate = overlapping.find(isTargetDuplicate);
      const hasNonDuplicateOverlap = overlapping.some((existing) => !isTargetDuplicate(existing));

      if (exactDuplicate && !hasNonDuplicateOverlap) {
        duplicatePairs.push({ moved, existing: exactDuplicate });
        duplicatesToDelete.push(moved.id);
        continue;
      }

      conflicts.push({ moved, existing: overlapping[0] });
    }

    if (conflicts.length > 0) {
      return res.status(409).json({
        error: `Rattachement impossible: des réservations entrent en conflit avec ${gite.nom}.`,
        skipped_duplicates_count: duplicatesToDelete.length,
        conflicts: conflicts.map((conflict) => ({
          moved: {
            id: conflict.moved.id,
            hote_nom: conflict.moved.hote_nom,
            date_entree: conflict.moved.date_entree,
            date_sortie: conflict.moved.date_sortie,
          },
          existing: {
            id: conflict.existing.id,
            hote_nom: conflict.existing.hote_nom,
            date_entree: conflict.existing.date_entree,
            date_sortie: conflict.existing.date_sortie,
          },
        })),
      });
    }

    await prisma.$transaction(async (tx) => {
      if (reservationsToMove.length > 0) {
        await tx.reservation.updateMany({
          where: { id: { in: reservationsToMove } },
          data: {
            gite_id,
            placeholder_id: null,
          },
        });
      }

      if (duplicatesToDelete.length > 0) {
        await tx.reservation.deleteMany({
          where: { id: { in: duplicatesToDelete } },
        });
      }

      await tx.reservationPlaceholder.delete({ where: { id: placeholderId } });
    });

    res.status(200).json({
      moved_count: reservationsToMove.length,
      deduplicated_count: duplicatePairs.length,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/import/preview", async (req, res, next) => {
  try {
    const payload = importPayloadSchema.parse(req.body);
    const { parsedRows, issues, detectedColumns, columnLabels, appliedColumnMap, missingRequiredFields } =
      parseImportContent(payload);

    const gites = await prisma.gite.findMany({
      select: { id: true, nom: true, prefixe_contrat: true },
      orderBy: [{ ordre: "asc" }, { nom: "asc" }],
    });
    const byPrefix = new Map(gites.map((gite) => [gite.prefixe_contrat.toUpperCase(), gite]));

    const abbreviationStats = new Map<string, { abbreviation: string; count: number }>();
    let withoutGiteCount = 0;

    for (const row of parsedRows) {
      if (!row.gite_abbreviation) {
        withoutGiteCount += 1;
        continue;
      }
      const current = abbreviationStats.get(row.gite_abbreviation) ?? {
        abbreviation: row.gite_abbreviation,
        count: 0,
      };
      current.count += 1;
      abbreviationStats.set(row.gite_abbreviation, current);
    }

    const abbreviations = [...abbreviationStats.values()]
      .sort((a, b) => a.abbreviation.localeCompare(b.abbreviation))
      .map((entry) => {
        const match = byPrefix.get(entry.abbreviation);
        return {
          ...entry,
          matched_gite_id: match?.id ?? null,
          matched_gite_nom: match?.nom ?? null,
          matched_gite_prefixe: match?.prefixe_contrat ?? null,
        };
      });

    const unknown = abbreviations.filter((entry) => !entry.matched_gite_id).map((entry) => entry.abbreviation);

    res.json({
      rows_count: parsedRows.length,
      issues,
      abbreviations,
      unknown_abbreviations: unknown,
      rows_without_gite: withoutGiteCount,
      detected_columns: detectedColumns.map((key) => ({
        key,
        label: columnLabels[key] ?? key,
      })),
      applied_column_map: appliedColumnMap,
      missing_required_fields: missingRequiredFields,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/import", async (req, res, next) => {
  try {
    const payload = importPayloadSchema.parse(req.body);
    const { parsedRows, issues } = parseImportContent(payload);
    const blockingIssues = issues.filter((issue) => issue.blocking !== false);
    const nonBlockingIssues = issues.filter((issue) => issue.blocking === false);
    if (blockingIssues.length > 0) {
      return res.status(400).json({ error: "Import invalide", issues: blockingIssues });
    }

    const fallbackGiteId = payload.gite_id ?? null;
    if (fallbackGiteId) {
      const fallbackGite = await prisma.gite.findUnique({ where: { id: fallbackGiteId }, select: { id: true } });
      if (!fallbackGite) {
        return res.status(404).json({ error: "Gîte de destination introuvable." });
      }
    }

    const gites = await prisma.gite.findMany({
      select: { id: true, prefixe_contrat: true, ...giteAvailabilityLinkSelect, ...giteCompositionSelect },
    });
    const giteByPrefix = new Map(gites.map((gite) => [gite.prefixe_contrat.toUpperCase(), gite.id]));
    const availabilityLinks = buildAvailabilityLinksByGite(gites);

    const normalizedMap = new Map<string, string>();
    for (const [abbr, giteId] of Object.entries(payload.abbreviation_map ?? {})) {
      normalizedMap.set(abbr.toUpperCase(), giteId);
    }

    const placeholders = await prisma.reservationPlaceholder.findMany({
      select: { id: true, abbreviation: true },
    });
    const placeholderByAbbr = new Map(placeholders.map((placeholder) => [placeholder.abbreviation, placeholder.id]));

    const rowsToCreate: Array<{ data: any; rowNumber: number }> = [];
    const importIssues: ImportIssue[] = [];
    const intervalsBySlot = new Map<string, Array<{ from: Date; to: Date; rowNumber: number; hote_nom: string }>>();

    const ensurePlaceholder = async (abbreviation: string) => {
      const existingId = placeholderByAbbr.get(abbreviation);
      if (existingId) return existingId;

      const created = await prisma.reservationPlaceholder.upsert({
        where: { organization_id_abbreviation: { organization_id: getOrganizationId(), abbreviation } },
        create: {
          abbreviation,
          label: `Import ${abbreviation}`,
        },
        update: {},
      });

      placeholderByAbbr.set(abbreviation, created.id);
      return created.id;
    };

    for (const row of parsedRows) {
      const sourceAbbreviation = row.gite_abbreviation?.toUpperCase() ?? null;
      let association: ReservationAssociation = { gite_id: null, placeholder_id: null };

      if (sourceAbbreviation) {
        const mappedGiteId = normalizedMap.get(sourceAbbreviation) ?? giteByPrefix.get(sourceAbbreviation) ?? null;
        if (mappedGiteId) {
          if (!availabilityLinks.has(mappedGiteId)) {
            importIssues.push({
              row: row.rowNumber,
              message: `Mapping invalide: le gîte ${mappedGiteId} n'existe pas.`,
            });
            continue;
          }
          association = { gite_id: mappedGiteId, placeholder_id: null };
        } else {
          const placeholderId = await ensurePlaceholder(sourceAbbreviation);
          association = { gite_id: null, placeholder_id: placeholderId };
        }
      } else if (fallbackGiteId) {
        association = { gite_id: fallbackGiteId, placeholder_id: null };
      } else {
        importIssues.push({
          row: row.rowNumber,
          message: "Aucun gîte détecté. Choisissez un gîte de destination ou mappez les abréviations.",
        });
        continue;
      }

      let computed: ReservationComputation;
      try {
        computed = computeReservationFields({
          gite_id: association.gite_id,
          placeholder_id: association.placeholder_id,
          hote_nom: row.hote_nom,
          telephone: row.telephone,
          email: row.email,
          date_entree: row.date_entree,
          date_sortie: row.date_sortie,
          nb_adultes: row.nb_adultes,
          nb_enfants_2_17: 0,
          prix_par_nuit: row.prix_par_nuit,
          prix_total: row.prix_total,
          source_paiement: row.source_paiement,
          commentaire: row.commentaire,
          frais_optionnels_montant: row.frais_optionnels_montant,
          frais_optionnels_libelle: row.frais_optionnels_libelle,
          frais_optionnels_declares: row.frais_optionnels_declares,
          options: {},
        });
      } catch (err) {
        importIssues.push({
          row: row.rowNumber,
          message: (err as Error).message,
        });
        continue;
      }

      const slotKey = association.gite_id ? `gite:${association.gite_id}` : `placeholder:${association.placeholder_id}`;
      const linkedSlots = association.gite_id
        ? [...(availabilityLinks.get(association.gite_id) ?? [])].map((id) => `gite:${id}`)
        : [];
      const plannedIntervals = intervalsBySlot.get(slotKey) ?? [];
      const plannedConflict = [slotKey, ...linkedSlots]
        .flatMap((key) => intervalsBySlot.get(key) ?? [])
        .find((entry) => entry.from < computed.dateSortie && entry.to > computed.dateEntree);
      if (plannedConflict) {
        importIssues.push({
          row: row.rowNumber,
          message: `Conflit avec la ligne ${plannedConflict.rowNumber} dans le même import.`,
          blocking: false,
        });
        continue;
      }

      const dbConflicts = await findConflicts({
        association,
        dateEntree: computed.dateEntree,
        dateSortie: computed.dateSortie,
      });
      if (dbConflicts.length > 0) {
        const first = dbConflicts[0];
        importIssues.push({
          row: row.rowNumber,
          message: `Chevauchement avec ${first.hote_nom} (${formatDateFr(first.date_entree)} - ${formatDateFr(first.date_sortie)}).`,
          blocking: false,
        });
        continue;
      }

      plannedIntervals.push({
        from: computed.dateEntree,
        to: computed.dateSortie,
        rowNumber: row.rowNumber,
        hote_nom: row.hote_nom,
      });
      intervalsBySlot.set(slotKey, plannedIntervals);

      rowsToCreate.push({
        rowNumber: row.rowNumber,
        data: {
          gite_id: association.gite_id,
          stay_group_id: crypto.randomUUID(),
          placeholder_id: association.placeholder_id,
          ...buildReservationOriginData({
            originSystem: "csv",
            originReference: `${payload.format}-${row.rowNumber}`,
            exportToIcal: false,
          }),
          hote_nom: row.hote_nom,
          telephone: row.telephone,
          email: row.email,
          date_entree: computed.dateEntree,
          date_sortie: computed.dateSortie,
          nb_nuits: computed.nbNuits,
          nb_adultes: row.nb_adultes,
          prix_par_nuit: computed.prixParNuit,
          prix_total: computed.prixTotal,
          source_paiement: row.source_paiement,
          commentaire: row.commentaire,
          remise_montant: 0,
          commission_channel_mode: "euro",
          commission_channel_value: 0,
          frais_optionnels_montant: round2(row.frais_optionnels_montant),
          frais_optionnels_libelle: row.frais_optionnels_libelle,
          frais_optionnels_declares: row.frais_optionnels_declares,
        },
      });
    }

    if (rowsToCreate.length === 0) {
      const blockingImportIssues = importIssues.filter((issue) => issue.blocking !== false);
      if (blockingImportIssues.length > 0 || importIssues.length === 0) {
        return res.status(400).json({
          error: "Import invalide",
          issues: blockingImportIssues.length > 0 ? blockingImportIssues : [{ row: 0, message: "Aucune ligne importable." }],
        });
      }

      return res.status(200).json({
        created_count: 0,
        skipped_count: importIssues.length,
        issues: [...nonBlockingIssues, ...importIssues],
        reservations: [],
      });
    }

    for (const row of rowsToCreate) {
      if (row.data.gite_id) {
        const tax = await newReservationTouristTax(row.data.gite_id, getBookingSource(row.data));
        if (tax) row.data.options = encodeJsonField({ tourist_tax: tax });
      }
    }
    const created = await prisma.$transaction(
      rowsToCreate.map((row) =>
        prisma.reservation.create({
          data: row.data,
          include: {
            gite: { select: { id: true, nom: true, prefixe_contrat: true, ordre: true } },
            placeholder: { select: { id: true, abbreviation: true, label: true } },
          },
        })
      )
    );

    return res.status(201).json({
      created_count: created.length,
      skipped_count: importIssues.length,
      issues: [...nonBlockingIssues, ...importIssues],
      reservations: created.map(hydrateReservation),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
