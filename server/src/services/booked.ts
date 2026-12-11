import { blockingGiteWhere } from "./giteAvailabilityLinks.js";
import type { BookingOptionUnitPrices } from "@contrats/shared";
import { computeTouristTax, createTouristTaxStayForSource, parseTouristTaxSettings, type TouristTaxStay, type TouristTaxResult, type TouristTaxCollectionSettings } from "@contrats/shared";
import { readTouristTaxCollectionSettings } from "./touristTaxCollection.js";
import prisma from "../db/prisma.js";
import { normalizeOptions, validateDocumentOccupancy } from "../routes/shared/rentalDocument.js";
import { fromJsonString, encodeJsonField } from "../utils/jsonFields.js";
import { round2, toNumber } from "../utils/money.js";
import { getBookedCalendarPeriodsForRange } from "./bookedCalendarPeriods.js";
import type { OptionsInput } from "./contractCalculator.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export const BOOKING_REQUEST_STATUS_VALUES = ["pending", "option", "approved", "rejected", "expired", "option_expired"] as const;
export type BookingRequestStatus = (typeof BOOKING_REQUEST_STATUS_VALUES)[number];
export const BOOKING_REQUEST_HOLD_HOURS = 24;

export class BookedValidationError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(params: {
    code: string;
    message: string;
    statusCode?: number;
    details?: Record<string, unknown>;
  }) {
    super(params.message);
    this.name = "BookedValidationError";
    this.code = params.code;
    this.statusCode = params.statusCode ?? 400;
    this.details = params.details;
  }
}

export type BookingQuote = {
  date_entree: string;
  date_sortie: string;
  nb_nuits: number;
  required_min_nights: number;
  nightly_breakdown: Array<{
    date: string;
    prix_par_nuit: number;
    min_nuits: number;
    season_rate_id: string;
  }>;
  montant_hebergement: number;
  total_options: number;
  taxe_sejour: number;
  tourist_tax?: TouristTaxStay;
  tourist_tax_result?: TouristTaxResult;
  total_global: number;
  arrhes_theoriques: number;
  options_unit_prices?: BookingOptionUnitPrices;
  options_detail: {
    draps: number;
    linge: number;
    menage: number;
    depart_tardif: number;
    chiens: number;
  };
};

type SeasonRateRow = {
  id: string;
  gite_id: string;
  date_debut: Date;
  date_fin: Date;
  prix_par_nuit: unknown;
  min_nuits: number;
  ordre: number;
};

type BookedQuoteGite = {
  id: string;
  capacite_max: number;
  nb_adultes_max: number;
  nb_enfants_max?: number | null;
  prix_nuit_liste?: unknown;
  prix_nuit_basse_saison?: unknown;
  prix_nuit_haute_saison?: unknown;
  min_nuits_toute_annee?: number | null;
  min_nuits_vacances_scolaires?: number | null;
  min_nuits_juillet_aout?: number | null;
  taxe_sejour_par_personne_par_nuit: unknown;
  taxe_sejour_config?: unknown;
  options_draps_par_lit: unknown;
  options_linge_toilette_par_personne: unknown;
  options_menage_forfait: unknown;
  options_depart_tardif_forfait: unknown;
  options_chiens_forfait: unknown;
  arrhes_taux_defaut: unknown;
  regle_animaux_acceptes: boolean;
  regle_bois_premiere_flambee: boolean;
  regle_tiers_personnes_info: boolean;
};

const toUtcDate = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new BookedValidationError({
      code: "invalid_date",
      message: "Date invalide.",
    });
  }
  return date;
};

export const parseBookedDateInput = (value: string, fieldLabel: string) => {
  const raw = String(value ?? "").trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new BookedValidationError({
      code: "invalid_date",
      message: `Date invalide pour ${fieldLabel}.`,
      details: { field: fieldLabel },
    });
  }
  return toUtcDate(Number(match[1]), Number(match[2]), Number(match[3]));
};

export const formatBookedDateInput = (value: Date | string) => {
  const date = typeof value === "string" ? new Date(value) : value;
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const addUtcDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

const enumerateNightStarts = (dateEntree: Date, dateSortie: Date) => {
  const nights: Date[] = [];
  for (let cursor = dateEntree; cursor.getTime() < dateSortie.getTime(); cursor = addUtcDays(cursor, 1)) {
    nights.push(cursor);
  }
  return nights;
};

const normalizeSeasonRate = (row: SeasonRateRow) => ({
  ...row,
  prix_par_nuit: toNumber(row.prix_par_nuit as any),
});

const parseNightlySuggestionList = (raw: unknown) => {
  const parsed = fromJsonString<unknown>(raw, []);
  return Array.isArray(parsed)
    ? parsed.map((value) => toNumber(value as any)).filter((value) => Number.isFinite(value) && value >= 0)
    : [];
};

const getDefaultNightlyPrice = (
  gite: Pick<BookedQuoteGite, "prix_nuit_liste" | "prix_nuit_basse_saison" | "prix_nuit_haute_saison">,
  mode: "low" | "high"
) => {
  const low = toNumber(gite.prix_nuit_basse_saison as any);
  const high = toNumber(gite.prix_nuit_haute_saison as any);
  const suggestions = parseNightlySuggestionList(gite.prix_nuit_liste);

  if (mode === "high") {
    if (high > 0) return high;
    if (suggestions.length > 0) return suggestions[suggestions.length - 1];
    return low;
  }

  if (low > 0) return low;
  if (suggestions.length > 0) return suggestions[0];
  return high;
};

const getDefaultMinNights = (
  gite: Pick<BookedQuoteGite, "min_nuits_toute_annee" | "min_nuits_vacances_scolaires" | "min_nuits_juillet_aout">,
  type?: string
) => {
  if (type === "july_august") return Math.max(1, Number(gite.min_nuits_juillet_aout) || 1);
  if (type === "school_holiday") return Math.max(1, Number(gite.min_nuits_vacances_scolaires) || 1);
  return Math.max(1, Number(gite.min_nuits_toute_annee) || 1);
};

export const buildQuoteSeasonRates = (params: {
  gite: BookedQuoteGite;
  dateEntree: Date;
  dateSortie: Date;
  seasonRates: SeasonRateRow[];
  calendarPeriods: Awaited<ReturnType<typeof getBookedCalendarPeriodsForRange>>;
}) => {
  const rows = [...params.seasonRates];

  for (let cursor = params.dateEntree; cursor.getTime() < params.dateSortie.getTime(); cursor = addUtcDays(cursor, 1)) {
    const hasExplicitRate = params.seasonRates.some(
      (rate) => rate.date_debut.getTime() <= cursor.getTime() && rate.date_fin.getTime() > cursor.getTime()
    );
    if (hasExplicitRate) continue;

    const date = formatBookedDateInput(cursor);
    const period = params.calendarPeriods.find((item) => item.start <= date && item.end > date);
    const isHighSeason = period?.type === "school_holiday" || period?.type === "july_august";

    rows.push({
      id: `default:${date}`,
      gite_id: params.gite.id,
      date_debut: cursor,
      date_fin: addUtcDays(cursor, 1),
      prix_par_nuit: getDefaultNightlyPrice(params.gite, isHighSeason ? "high" : "low"),
      min_nuits: getDefaultMinNights(params.gite, period?.type),
      ordre: Number.MAX_SAFE_INTEGER,
    });
  }

  return rows;
};

const normalizeOptionsForGite = (gite: {
  regle_animaux_acceptes: boolean;
  regle_bois_premiere_flambee: boolean;
  regle_tiers_personnes_info: boolean;
}, options: OptionsInput | null | undefined) => normalizeOptions(options ?? {}, gite);

export const BOOKING_BLOCKING_STATUSES = ["pending", "option"];

export const expireStaleBookingRequests = async (now = new Date()) => {
  await prisma.bookingRequest.updateMany({
    where: { status: "pending", hold_expires_at: { lte: now } },
    data: { status: "expired", decided_at: now },
  });
  await prisma.bookingRequest.updateMany({
    where: { status: "option", hold_expires_at: { lte: now } },
    data: { status: "option_expired", decided_at: now },
  });
};

const parisDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" });
const parisOffset = new Intl.DateTimeFormat("en", { timeZone: "Europe/Paris", timeZoneName: "longOffset" });
export const getBookingOptionDeadline = (arrival: Date, now = new Date(), requestedDay?: string) => {
  const today = parisDay.format(now);
  const arrivalDay = formatBookedDateInput(arrival);
  const inSevenDays = new Date(Date.parse(today) + 7 * DAY_MS).toISOString().slice(0, 10);
  const day = requestedDay ?? (inSevenDays < arrivalDay ? inSevenDays : arrivalDay);
  if (day < today || day > arrivalDay) {
    throw new BookedValidationError({
      code: "invalid_option_deadline",
      message: "Choisissez une échéance entre aujourd’hui et le jour de l’arrivée.",
    });
  }
  const offset = parisOffset.formatToParts(new Date(day + "T12:00:00Z"))
    .find(({ type }) => type === "timeZoneName")?.value.replace("GMT", "") || "+00:00";
  return new Date(day + "T23:59:59.999" + offset);
};

export const getBookingRequestHoldExpiresAt = (now = new Date()) =>
  new Date(now.getTime() + BOOKING_REQUEST_HOLD_HOURS * 60 * 60 * 1000);

export const ensureBookingRequestPending = (bookingRequest: {
  status: string;
  hold_expires_at: Date;
  payment?: { status: string } | null;
}) => {
  if (bookingRequest.payment) throw new BookedValidationError({ statusCode: 409, code: "online_payment_locked", message: "Cette demande est liée à un paiement en ligne et son suivi est automatique." });
  if (bookingRequest.status !== "pending") {
    throw new BookedValidationError({
      code: "invalid_status",
      message: "Cette demande n'est plus en attente.",
      statusCode: 409,
    });
  }
  if (bookingRequest.hold_expires_at.getTime() <= Date.now()) {
    throw new BookedValidationError({
      code: "request_expired",
      message: "Cette demande a expiré.",
      statusCode: 409,
    });
  }
};

export const loadSeasonRatesForGite = async (giteId: string) =>
  (await prisma.giteSeasonRate.findMany({
    where: { gite_id: giteId },
    orderBy: [{ ordre: "asc" }, { date_debut: "asc" }, { createdAt: "asc" }],
  })) as SeasonRateRow[];

export const findOverlappingSeasonRates = async (params: {
  giteId: string;
  dateDebut: Date;
  dateFin: Date;
  excludeId?: string;
}) =>
  prisma.giteSeasonRate.findMany({
    where: {
      gite_id: params.giteId,
      date_debut: { lt: params.dateFin },
      date_fin: { gt: params.dateDebut },
      ...(params.excludeId ? { NOT: { id: params.excludeId } } : {}),
    },
    orderBy: [{ date_debut: "asc" }, { ordre: "asc" }],
  });

export const assertNoSeasonRateOverlap = async (params: {
  giteId: string;
  dateDebut: Date;
  dateFin: Date;
  excludeId?: string;
}) => {
  const overlaps = await findOverlappingSeasonRates(params);
  if (overlaps.length > 0) {
    throw new BookedValidationError({
      code: "season_overlap",
      message: "Cette période chevauche une autre saison pour ce gîte.",
      statusCode: 409,
    });
  }
};

const resolveOptionAmounts = (params: {
  gite: {
    taxe_sejour_par_personne_par_nuit: unknown;
    options_draps_par_lit: unknown;
    options_linge_toilette_par_personne: unknown;
    options_menage_forfait: unknown;
    options_depart_tardif_forfait: unknown;
    options_chiens_forfait: unknown;
  };
  options: OptionsInput;
  nbNuits: number;
  nbAdultes: number;
}) => {
  const drapsTarif =
    params.options.draps?.prix_unitaire !== undefined
      ? toNumber(params.options.draps.prix_unitaire)
      : toNumber(params.gite.options_draps_par_lit as any);
  const lingeTarif = toNumber(params.gite.options_linge_toilette_par_personne as any);
  const menageTarif = toNumber(params.gite.options_menage_forfait as any);
  const departTardifTarif =
    params.options.depart_tardif?.prix_forfait !== undefined
      ? toNumber(params.options.depart_tardif.prix_forfait)
      : toNumber(params.gite.options_depart_tardif_forfait as any);
  const chiensTarif =
    params.options.chiens?.prix_unitaire !== undefined
      ? toNumber(params.options.chiens.prix_unitaire)
      : toNumber(params.gite.options_chiens_forfait as any);

  const draps = params.options.draps?.enabled
    ? params.options.draps?.offert
      ? 0
      : round2(drapsTarif * Math.max(0, params.options.draps.nb_lits ?? 0))
    : 0;
  const linge = params.options.linge_toilette?.enabled
    ? params.options.linge_toilette?.offert
      ? 0
      : round2(lingeTarif * Math.max(0, params.options.linge_toilette.nb_personnes ?? 0))
    : 0;
  const menage = params.options.menage?.enabled ? ((params.options.menage.offert || params.options.menage.inclus) ? 0 : round2(menageTarif)) : 0;
  const departTardif = params.options.depart_tardif?.enabled
    ? params.options.depart_tardif.offert
      ? 0
      : round2(departTardifTarif)
    : 0;
  const chiens = params.options.chiens?.enabled
    ? params.options.chiens.offert
      ? 0
      : round2(chiensTarif * Math.max(0, params.options.chiens.nb ?? 1) * params.nbNuits)
    : 0;
  const total_options = round2(draps + linge + menage + departTardif + chiens);
  const taxe_sejour = round2(params.nbAdultes * params.nbNuits * toNumber(params.gite.taxe_sejour_par_personne_par_nuit as any));

  return {
    total_options,
    taxe_sejour,
    options_unit_prices: { draps: drapsTarif, linge: lingeTarif, menage: menageTarif, depart_tardif: departTardifTarif, chiens: chiensTarif },
    options_detail: {
      draps,
      linge,
      menage,
      depart_tardif: departTardif,
      chiens,
    },
  };
};

// Editing services must keep the accommodation and tax already quoted to the guest.
export const reviseBookingRequestOptions = (params: {
  gite: BookedQuoteGite;
  options: OptionsInput;
  quote: BookingQuote;
  nbAdultes: number;
}) => {
  const options = normalizeOptionsForGite(params.gite, params.options);
  if (params.options.chiens?.enabled && !options.chiens?.enabled) {
    throw new BookedValidationError({ code: "pets_not_allowed", message: "Autorisez les animaux pour ce séjour avant d’ajouter un chien." });
  }
  const quote = params.quote;
  if (!Number.isFinite(quote.total_global) || !Number.isFinite(quote.total_options) || !(quote.nb_nuits > 0)) {
    throw new BookedValidationError({ code: "invalid_quote", message: "L’estimation de cette demande est incomplète. Vérifiez les dates avant de modifier les options.", statusCode: 409 });
  }
  const amounts = resolveOptionAmounts({ gite: params.gite, options, nbNuits: quote.nb_nuits, nbAdultes: params.nbAdultes });
  return {
    options,
    quote: {
      ...quote,
      total_options: amounts.total_options,
      options_detail: amounts.options_detail,
      options_unit_prices: amounts.options_unit_prices,
      total_global: round2(quote.total_global - quote.total_options + amounts.total_options),
    },
  };
};

export const computeSeasonQuote = async (params: {
  collectionSettings?: TouristTaxCollectionSettings;
  gite: BookedQuoteGite;
  dateEntree: Date;
  dateSortie: Date;
  nbAdultes: number;
  nbEnfants: number;
  options?: OptionsInput | null;
  seasonRates?: SeasonRateRow[];
  availableNights?: number;
}) => {
  const nbNuits = Math.round((params.dateSortie.getTime() - params.dateEntree.getTime()) / DAY_MS);
  if (nbNuits <= 0) {
    throw new BookedValidationError({
      code: "invalid_range",
      message: "La date de sortie doit être postérieure à la date d'entrée.",
    });
  }

  const occupancyError = validateDocumentOccupancy({
    gite: {
      capacite_max: params.gite.capacite_max,
      nb_adultes_max: params.gite.nb_adultes_max,
      nb_enfants_max: params.gite.nb_enfants_max ?? 0,
    },
    nbAdultes: params.nbAdultes,
    nbEnfants: params.nbEnfants,
  });
  if (occupancyError) {
    const firstIssue = occupancyError.issues[0];
    throw new BookedValidationError({
      code: "occupancy_invalid",
      message: firstIssue?.message ?? "Capacité invalide pour ce gîte.",
      details: { path: firstIssue?.path ?? [] },
    });
  }

  const seasonRates = (params.seasonRates ?? (await loadSeasonRatesForGite(params.gite.id))).map(normalizeSeasonRate);
  const nightlyBreakdown = enumerateNightStarts(params.dateEntree, params.dateSortie).map((nightStart) => {
    const seasonRate = seasonRates.find(
      (item) => item.date_debut.getTime() <= nightStart.getTime() && item.date_fin.getTime() > nightStart.getTime(),
    );
    if (!seasonRate) {
      throw new BookedValidationError({
        code: "season_gap",
        message: `Aucun tarif saisonnier n'est configuré pour la nuit du ${formatBookedDateInput(nightStart)}.`,
        statusCode: 409,
        details: {
          date: formatBookedDateInput(nightStart),
        },
      });
    }

    return {
      date: formatBookedDateInput(nightStart),
      prix_par_nuit: seasonRate.prix_par_nuit,
      min_nuits: Math.max(1, Number(seasonRate.min_nuits) || 1),
      season_rate_id: seasonRate.id,
    };
  });

  const configuredMinimumNights = nightlyBreakdown.reduce((max, item) => Math.max(max, item.min_nuits), 1);
  const availableNights = Math.max(0, Number(params.availableNights) || 0);
  const required_min_nights = availableNights > 0
    ? Math.min(configuredMinimumNights, availableNights)
    : configuredMinimumNights;
  if (nbNuits < required_min_nights) {
    throw new BookedValidationError({
      code: "min_nights",
      message: `La durée minimale pour cette période est de ${required_min_nights} nuit(s).`,
      statusCode: 409,
      details: {
        required_min_nights,
      },
    });
  }

  const normalizedOptions = normalizeOptionsForGite(params.gite, params.options);
  const montant_hebergement = round2(
    nightlyBreakdown.reduce((sum, item) => sum + item.prix_par_nuit, 0),
  );
  const resolvedOptions = resolveOptionAmounts({
    gite: params.gite,
    options: normalizedOptions,
    nbNuits,
    nbAdultes: params.nbAdultes,
  });
  const taxSettings = parseTouristTaxSettings(params.gite.taxe_sejour_config);
  const taxStay: TouristTaxStay | undefined = params.options?.tourist_tax ?? (taxSettings ? createTouristTaxStayForSource(taxSettings, "Direct", params.collectionSettings ?? await readTouristTaxCollectionSettings()) : undefined);
  const tax = taxStay ? computeTouristTax({ stay: taxStay, nights: nbNuits, adults: params.nbAdultes,
    children: params.nbEnfants, accommodation: montant_hebergement, start: formatBookedDateInput(params.dateEntree) }) : null;
  if (tax?.issues.length) throw new BookedValidationError({ code: "tourist_tax", message: tax.issues.join(" "), statusCode: 400 });
  const total_global = round2((tax?.accommodation_amount ?? montant_hebergement) + resolvedOptions.total_options + (tax?.host_amount ?? 0));
  const arrhes_theoriques = round2(montant_hebergement * toNumber(params.gite.arrhes_taux_defaut as any));

  return {
    date_entree: formatBookedDateInput(params.dateEntree),
    date_sortie: formatBookedDateInput(params.dateSortie),
    nb_nuits: nbNuits,
    required_min_nights,
    nightly_breakdown: nightlyBreakdown,
    montant_hebergement,
    total_options: resolvedOptions.total_options,
    taxe_sejour: tax?.amount ?? resolvedOptions.taxe_sejour,
    ...(tax && taxStay ? { tourist_tax: taxStay, tourist_tax_result: tax } : {}),
    total_global,
    arrhes_theoriques,
    options_detail: resolvedOptions.options_detail,
    options_unit_prices: resolvedOptions.options_unit_prices,
  } satisfies BookingQuote;
};

export const computeBookedQuote = async (params: {
  gite: BookedQuoteGite;
  dateEntree: Date;
  dateSortie: Date;
  nbAdultes: number;
  nbEnfants: number;
  options?: OptionsInput | null;
  excludeBookingRequestId?: string;
}) => {
  const [seasonRates, calendarPeriods, availableNights] = await Promise.all([
    loadSeasonRatesForGite(params.gite.id),
    getBookedCalendarPeriodsForRange({
      from: formatBookedDateInput(params.dateEntree),
      to: formatBookedDateInput(params.dateSortie),
      zone: "B",
    }),
    getAvailableNightsUntilNextBlock({
      giteId: params.gite.id,
      dateEntree: params.dateEntree,
      dateSortie: params.dateSortie,
      excludeBookingRequestId: params.excludeBookingRequestId,
    }),
  ]);

  return computeSeasonQuote({
    gite: params.gite,
    dateEntree: params.dateEntree,
    dateSortie: params.dateSortie,
    nbAdultes: params.nbAdultes,
    nbEnfants: params.nbEnfants,
    options: params.options,
    availableNights,
    seasonRates: buildQuoteSeasonRates({
      gite: params.gite,
      dateEntree: params.dateEntree,
      dateSortie: params.dateSortie,
      seasonRates,
      calendarPeriods,
    }),
  });
};

const getAvailableNightsUntilNextBlock = async (params: {
  giteId: string;
  dateEntree: Date;
  dateSortie: Date;
  excludeBookingRequestId?: string;
}) => {
  await expireStaleBookingRequests();

  const [nextReservations, nextBookingRequests] = await Promise.all([
    prisma.reservation.findMany({
      where: {
        ...blockingGiteWhere(params.giteId),
        date_entree: { gte: params.dateSortie },
      },
      orderBy: { date_entree: "asc" },
      select: { date_entree: true },
      take: 1,
    }),
    prisma.bookingRequest.findMany({
      where: {
        ...blockingGiteWhere(params.giteId),
        status: { in: BOOKING_BLOCKING_STATUSES },
        hold_expires_at: { gt: new Date() },
        date_entree: { gte: params.dateSortie },
        ...(params.excludeBookingRequestId ? { NOT: { id: params.excludeBookingRequestId } } : {}),
      },
      orderBy: { date_entree: "asc" },
      select: { date_entree: true },
      take: 1,
    }),
  ]);

  const nextBlockedDate = [nextReservations[0]?.date_entree, nextBookingRequests[0]?.date_entree]
    .filter((date): date is Date => Boolean(date))
    .sort((left, right) => left.getTime() - right.getTime())[0];

  if (!nextBlockedDate) return undefined;
  return Math.max(0, Math.round((nextBlockedDate.getTime() - params.dateEntree.getTime()) / DAY_MS));
};

export const loadBookedConflicts = async (params: {
  giteId: string;
  dateEntree: Date;
  dateSortie: Date;
  excludeBookingRequestId?: string;
}) => {
  await expireStaleBookingRequests();

  const [reservations, bookingRequests] = await Promise.all([
    prisma.reservation.findMany({
      where: {
        ...blockingGiteWhere(params.giteId),
        date_entree: { lt: params.dateSortie },
        date_sortie: { gt: params.dateEntree },
      },
      orderBy: { date_entree: "asc" },
      select: {
        id: true,
        hote_nom: true,
        gite_id: true,
        date_entree: true,
        date_sortie: true,
      },
    }),
    prisma.bookingRequest.findMany({
      where: {
        ...blockingGiteWhere(params.giteId),
        status: { in: BOOKING_BLOCKING_STATUSES },
        hold_expires_at: { gt: new Date() },
        date_entree: { lt: params.dateSortie },
        date_sortie: { gt: params.dateEntree },
        ...(params.excludeBookingRequestId ? { NOT: { id: params.excludeBookingRequestId } } : {}),
      },
      orderBy: { date_entree: "asc" },
      select: {
        id: true,
        hote_nom: true,
        gite_id: true,
        date_entree: true,
        date_sortie: true,
        hold_expires_at: true,
      },
    }),
  ]);

  return {
    reservations,
    bookingRequests,
  };
};

export const assertBookedAvailability = async (params: {
  giteId: string;
  dateEntree: Date;
  dateSortie: Date;
  excludeBookingRequestId?: string;
}) => {
  const conflicts = await loadBookedConflicts(params);
  if (conflicts.reservations.length > 0) {
    throw new BookedValidationError({
      code: "reservation_conflict",
      message: "Le gîte est déjà réservé sur cette période.",
      statusCode: 409,
      details: {
        conflicts: conflicts.reservations.map((item) => ({
          type: "reservation",
          id: item.id,
          hote_nom: item.gite_id === params.giteId ? item.hote_nom : "",
          date_entree: item.date_entree,
          date_sortie: item.date_sortie,
        })),
      },
    });
  }
  if (conflicts.bookingRequests.length > 0) {
    throw new BookedValidationError({
      code: "booking_request_conflict",
      message: "Le gîte est temporairement bloqué par une autre demande.",
      statusCode: 409,
      details: {
        conflicts: conflicts.bookingRequests.map((item) => ({
          type: "booking_request",
          id: item.id,
          hote_nom: item.gite_id === params.giteId ? item.hote_nom : "",
          date_entree: item.date_entree,
          date_sortie: item.date_sortie,
          hold_expires_at: item.hold_expires_at,
        })),
      },
    });
  }
};

export const hydrateSeasonRate = (seasonRate: SeasonRateRow) => ({
  ...seasonRate,
  prix_par_nuit: toNumber(seasonRate.prix_par_nuit as any),
});

export const hydrateBookingRequest = (bookingRequest: any) => ({
  ...bookingRequest,
  nb_enfants_2_17: Math.max(0, Number(bookingRequest.nb_enfants_2_17) || 0),
  options: fromJsonString<OptionsInput>(bookingRequest.options, {}),
  pricing_snapshot: fromJsonString<BookingQuote>(bookingRequest.pricing_snapshot, {} as BookingQuote),
});

export const encodeBookingRequestOptions = (options: OptionsInput | undefined) =>
  encodeJsonField(options ?? {});

export const encodeBookingRequestPricingSnapshot = (pricingSnapshot: BookingQuote) =>
  encodeJsonField(pricingSnapshot);
