import ical from "node-ical";
import {
  bookingChannelMatchKey,
  getBookingSource,
  hasIcalToVerifyMarker,
  ICAL_TO_VERIFY_MARKER,
  stripIcalToVerifyMarker,
} from "@contrats/shared";
import prisma from "../db/prisma.js";
import { getOrganizationId } from "./organizationContext.js";
import { listBookingChannels } from "./bookingChannels.js";
import { newReservationTouristTax } from "./touristTaxCollection.js";
import { encodeJsonField } from "../utils/jsonFields.js";
import { env } from "../config/env.js";
import { appendImportLog, buildImportLogEntry, readImportLog } from "./importLog.js";
import {
  mergeIcalCronConfig,
  readIcalCronConfig,
  writeIcalCronConfig,
  type IcalCronConfig,
} from "./icalCronSettings.js";
import {
  acquireIcalCronLock,
  readIcalCronRunState,
  releaseIcalCronLock,
  updateIcalCronRunState,
  type IcalCronRunStatus,
} from "./icalCronRunState.js";
import {
  hasMeaningfulImportedComment,
  isUnknownHostName,
  normalizeImportedHostName,
  toImportedReservationHostName,
} from "../utils/reservationText.js";
import {
  buildIcalConflictFingerprint,
  syncIcalConflictRecords,
  type IcalConflictDraft,
  type IcalConflictSnapshot,
} from "./icalConflicts.js";
import {
  hasAirbnbNotAvailableMarker,
  resolveIcalReservationSource,
  shouldPreferIcalReservation,
  shouldUpdateIcalReservationSource,
} from "../utils/icalReservationSource.js";
import { getIcalStayPeriodKey, loadRecentlyDeletedIcalPeriods } from "./icalDeletedStays.js";
import { extractAirbnbReservationUrl } from "../utils/airbnbReservationUrl.js";
import { buildReservationOriginData, getReservationOriginSystem } from "../utils/reservationOrigin.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const normalizeTextKey = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "");

const SOURCE_BY_NORMALIZED_KEY = new Map<string, string>([
  [normalizeTextKey("Abritel"), "Abritel"],
  [normalizeTextKey("Airbnb"), "Airbnb"],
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

const DEFAULT_SOURCE = "A définir";
const PLATFORM_SOURCES = new Set(["Airbnb", "Abritel", "Gites de France", "HomeExchange"]);
const AUTO_SYNC_GUARD_WINDOW_MS = 10 * 60 * 1000;
const AUTO_SYNC_LOG_SOURCES = new Set(["ical-manual", "ical-cron", "ical-startup"]);

export class IcalSyncAlreadyRunningError extends Error {
  constructor() {
    super("Une synchronisation iCal est déjà en cours.");
    this.name = "IcalSyncAlreadyRunningError";
  }
}

export type IcalSourceRow = {
  id: string;
  gite_id: string;
  type: string;
  url: string;
  include_summary: string | null;
  exclude_summary: string | null;
  is_active: boolean;
  ordre: number;
  createdAt: Date;
  updatedAt: Date;
  gite: {
    id: string;
    nom: string;
    prefixe_contrat: string;
    ordre: number;
    nb_adultes_habituel: number;
  };
};

type ParsedIcalReservation = {
  id: string;
  gite_id: string;
  gite_nom: string;
  source_id: string;
  source_url: string;
  source_type: string;
  booking_source?: string;
  uid: string;
  summary: string;
  description: string;
  airbnb_url: string | null;
  date_entree: string;
  date_sortie: string;
  hote_nom: string | null;
  nb_adultes_habituel: number;
};

export type IcalSyncStatus = "new" | "existing" | "existing_updatable" | "conflict";

export type IcalPreviewItem = ParsedIcalReservation & {
  final_source: string;
  status: IcalSyncStatus;
  existing_id: string | null;
  conflict_id: string | null;
  conflict_reason?: "overlap" | "modified";
  update_fields: Array<"airbnb_url" | "hote_nom" | "source_paiement" | "booking_source">;
};

export type IcalSourceError = {
  source_id: string;
  gite_id: string;
  gite_nom: string;
  url: string;
  message: string;
};

export type IcalPreviewResult = {
  fetched_sources: number;
  parsed_events: number;
  errors: IcalSourceError[];
  reservations: IcalPreviewItem[];
  counts: {
    new: number;
    existing: number;
    existing_updatable: number;
    conflict: number;
  };
};

export type IcalPumpFollowUpResult = {
  source: "pump-ical-follow-up";
  status: "success" | "error";
  message: string;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  reservation_count: number;
  updated_at: string | null;
  session_id: string | null;
};

export type IcalSyncResult = IcalPreviewResult & {
  created_count: number;
  updated_count: number;
  deleted_count: number;
  skipped_count: number;
  to_verify_marked_count: number;
  to_verify_cleared_count: number;
  per_gite: Record<string, { inserted: number; updated: number; skipped: number }>;
  inserted_items: Array<{ reservationId: string; giteName: string; giteId: string; checkIn: string; checkOut: string; source: string }>;
  updated_items: Array<{
    reservationId: string;
    giteName: string;
    giteId: string;
    checkIn: string;
    checkOut: string;
    source: string;
    updatedFields: string[];
  }>;
  deleted_items: Array<{ giteName: string; giteId: string; checkIn: string; checkOut: string; source: string }>;
  pump_follow_up?: IcalPumpFollowUpResult;
};

export type IcalCronState = {
  config: IcalCronConfig;
  scheduler: "external";
  running: boolean;
  last_run_at: string | null;
  last_success_at: string | null;
  last_status: IcalCronRunStatus;
  last_error: string | null;
  last_result: IcalSyncResult | null;
};

export type IcalAutoSyncStatus =
  | "success"
  | "skipped-disabled"
  | "skipped-no-sources"
  | "skipped-recent"
  | "shared-running";

export type IcalAutoSyncResponse = {
  status: IcalAutoSyncStatus;
  summary: IcalSyncResult | null;
  message: string;
};

const toIsoDate = (date: Date) => date.toISOString().slice(0, 10);

const parseIsoDateToUtc = (iso: string) => {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const value = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(value.getTime()) ||
    value.getUTCFullYear() !== year ||
    value.getUTCMonth() !== month - 1 ||
    value.getUTCDate() !== day
  ) {
    return null;
  }

  return value;
};

const splitSummaryFilter = (raw: string | null | undefined) => {
  if (!raw) return [] as string[];
  return raw
    .split(/\r?\n|,|;/)
    .map((item) => item.trim())
    .filter(Boolean);
};

const summaryMatches = (summary: string, filter: string) => {
  const left = summary.toLowerCase();
  const right = filter.toLowerCase();
  return left.includes(right);
};

const shouldKeepBySummary = (summary: string, source: IcalSourceRow) => {
  const includes = splitSummaryFilter(source.include_summary);
  const excludes = splitSummaryFilter(source.exclude_summary);

  if (includes.length > 0 && !includes.some((entry) => summaryMatches(summary, entry))) {
    return false;
  }

  if (excludes.length > 0 && excludes.some((entry) => summaryMatches(summary, entry))) {
    return false;
  }

  return true;
};

const normalizeSource = (rawType: string) => {
  const normalized = SOURCE_BY_NORMALIZED_KEY.get(normalizeTextKey(rawType.trim()));
  return normalized ?? DEFAULT_SOURCE;
};

const isPlatformSource = (value: string | null | undefined) =>
  typeof value === "string" && PLATFORM_SOURCES.has(normalizeSource(value));

const hasNonEmptyText = (value: string | null | undefined) => typeof value === "string" && value.trim().length > 0;

const toFiniteNumber = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const hasMeaningfulMissingIcalReservationDetails = (reservation: {
  telephone?: string | null;
  email?: string | null;
  commentaire?: string | null;
  prix_total?: unknown;
  prix_par_nuit?: unknown;
}) =>
  hasNonEmptyText(reservation.telephone) ||
  hasNonEmptyText(reservation.email) ||
  hasMeaningfulImportedComment(stripIcalToVerifyMarker(reservation.commentaire)) ||
  toFiniteNumber(reservation.prix_total) > 0 ||
  toFiniteNumber(reservation.prix_par_nuit) > 0;

const getReservationPeriodKey = (params: { gite_id: string; date_entree: string; date_sortie: string }) =>
  getIcalStayPeriodKey(params.gite_id, params.date_entree, params.date_sortie);

const isAirbnbAvailabilityBlock = (item: ParsedIcalReservation) =>
  normalizeSource(item.source_type) === "Airbnb" &&
  !item.airbnb_url &&
  hasAirbnbNotAvailableMarker(item.summary);

const extractHostName = (summary: string) => {
  const cleaned = summary
    .replace(/\b(airbnb|reserved|booked|not available|unavailable|blocked|indisponible|bloque)\b/gi, "")
    .replace(/[-_:()]/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (!cleaned) return null;

  const normalized = normalizeTextKey(cleaned);
  if (
    normalized === "reserved" ||
    normalized === "booked" ||
    normalized === "notavailable" ||
    normalized === "unavailable" ||
    normalized === "blocked"
  ) {
    return null;
  }

  return cleaned.slice(0, 120);
};

const formatIcalDate = (value: unknown) => {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return null;

  const utcHour = value.getUTCHours();
  if (utcHour === 22) {
    return toIsoDate(new Date(value.getTime() + 2 * 60 * 60 * 1000));
  }
  if (utcHour === 23) {
    return toIsoDate(new Date(value.getTime() + 60 * 60 * 1000));
  }

  return toIsoDate(value);
};

const resolveReservationSource = (reservation: Pick<ParsedIcalReservation, "source_type" | "hote_nom" | "summary">) =>
  resolveIcalReservationSource({
    normalizedSourceType: normalizeSource(reservation.source_type),
    hostName: reservation.hote_nom,
    summary: reservation.summary,
  });

const pickPreferredReservation = (left: ParsedIcalReservation, right: ParsedIcalReservation) =>
  shouldPreferIcalReservation(
    {
      normalizedSourceType: normalizeSource(left.source_type),
      hostName: left.hote_nom,
      summary: left.summary,
    },
    {
      normalizedSourceType: normalizeSource(right.source_type),
      hostName: right.hote_nom,
      summary: right.summary,
    }
  )
    ? left
    : right;

const dedupeParsedReservations = (items: ParsedIcalReservation[]) => {
  const byPeriod = new Map<string, ParsedIcalReservation>();

  for (const item of items) {
    const key = getReservationPeriodKey(item);
    const previous = byPeriod.get(key);
    if (!previous) {
      byPeriod.set(key, item);
      continue;
    }

    byPeriod.set(key, pickPreferredReservation(previous, item));
  }

  return [...byPeriod.values()].sort((left, right) => {
    const byGite = left.gite_nom.localeCompare(right.gite_nom);
    if (byGite !== 0) return byGite;
    const byStart = left.date_entree.localeCompare(right.date_entree);
    if (byStart !== 0) return byStart;
    return left.date_sortie.localeCompare(right.date_sortie);
  });
};

const readIcalResponseText = async (response: Response, controller: AbortController) => {
  const contentLength = Number(response.headers?.get?.("content-length") ?? "");
  if (Number.isFinite(contentLength) && contentLength > env.ICAL_MAX_RESPONSE_BYTES) {
    controller.abort();
    throw new Error(`Flux iCal trop volumineux (maximum ${env.ICAL_MAX_RESPONSE_BYTES} octets).`);
  }

  // Some test and integration fetch implementations only expose text(). Keep
  // that fallback, while production reads the stream with a hard byte ceiling.
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > env.ICAL_MAX_RESPONSE_BYTES) {
      throw new Error(`Flux iCal trop volumineux (maximum ${env.ICAL_MAX_RESPONSE_BYTES} octets).`);
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > env.ICAL_MAX_RESPONSE_BYTES) {
        controller.abort();
        throw new Error(`Flux iCal trop volumineux (maximum ${env.ICAL_MAX_RESPONSE_BYTES} octets).`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks).toString("utf8");
};

const fetchSourceReservations = async (source: IcalSourceRow): Promise<ParsedIcalReservation[]> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.ICAL_FETCH_TIMEOUT_MS);
  let response: Response;

  try {
    response = await fetch(source.url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timeout);
    if (controller.signal.aborted) {
      throw new Error(`Délai iCal dépassé (${env.ICAL_FETCH_TIMEOUT_MS} ms).`);
    }
    throw error;
  }

  try {
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const text = await readIcalResponseText(response, controller);
    const parsed = ical.parseICS(text) as Record<string, any>;
    const reservations: ParsedIcalReservation[] = [];

    let fallbackIndex = 0;
    for (const event of Object.values(parsed)) {
      if (!event || event.type !== "VEVENT") continue;

      const summary = String(event.summary ?? "").trim();
      if (!shouldKeepBySummary(summary, source)) continue;

      const date_entree = formatIcalDate(event.start);
      const date_sortie = formatIcalDate(event.end);
      if (!date_entree || !date_sortie) continue;

      const start = parseIsoDateToUtc(date_entree);
      const end = parseIsoDateToUtc(date_sortie);
      if (!start || !end || end.getTime() <= start.getTime()) continue;

      fallbackIndex += 1;
      const uid = String(event.uid ?? `event-${fallbackIndex}`);
      const description = String(event.description ?? "").trim();

      reservations.push({
        id: `${source.id}|${uid}|${date_entree}|${date_sortie}`,
        gite_id: source.gite.id,
        gite_nom: source.gite.nom,
        source_id: source.id,
        source_url: source.url,
        source_type: source.type,
        uid,
        summary,
        description,
        airbnb_url: source.type.trim().toLowerCase() === "airbnb" ? extractAirbnbReservationUrl(description) : null,
        date_entree,
        date_sortie,
        hote_nom: normalizeImportedHostName(extractHostName(summary)),
        nb_adultes_habituel: source.gite.nb_adultes_habituel,
      });
    }

    return reservations;
  } finally {
    clearTimeout(timeout);
  }
};

const buildIcalSourceQuery = (onlyActive = true) => ({
  where: onlyActive ? { is_active: true } : undefined,
  orderBy: [
    { gite: { ordre: "asc" as const } },
    { gite: { nom: "asc" as const } },
    { ordre: "asc" as const },
    { createdAt: "asc" as const },
  ],
  include: {
    gite: {
      select: {
        id: true,
        nom: true,
        prefixe_contrat: true,
        ordre: true,
        nb_adultes_habituel: true,
      },
    },
  },
});

export const listIcalSources = async (onlyActive = false) => {
  const rows = (await prisma.icalSource.findMany(buildIcalSourceQuery(onlyActive))) as IcalSourceRow[];
  return rows;
};

const buildUpdateFields = (existing: any, reservation: ParsedIcalReservation) => {
  const fields: IcalPreviewItem["update_fields"] = [];
  const resolvedSource = resolveReservationSource(reservation);

  if (isUnknownHostName(existing.hote_nom) && reservation.hote_nom) {
    fields.push("hote_nom");
  }

  if (reservation.airbnb_url && reservation.airbnb_url !== existing.airbnb_url) {
    fields.push("airbnb_url");
  }
  if (reservation.booking_source && !existing.booking_source &&
    existing.origin_system === "ical" && existing.origin_reference === reservation.uid) {
    fields.push("booking_source");
  }

  if (
    shouldUpdateIcalReservationSource({
      currentSource: existing.source_paiement,
      currentHostName: existing.hote_nom,
      nextSource: resolvedSource,
    })
  ) {
    fields.push("source_paiement");
  }

  return fields;
};

const buildUpdateData = (existing: any, reservation: ParsedIcalReservation) => {
  const fields = buildUpdateFields(existing, reservation);
  const data: Record<string, unknown> = {};
  for (const field of fields) {
    if (field === "airbnb_url") {
      data.airbnb_url = reservation.airbnb_url;
      continue;
    }
    if (field === "hote_nom" && reservation.hote_nom) {
      data.hote_nom = reservation.hote_nom;
      continue;
    }
    if (field === "source_paiement") {
      data.source_paiement = resolveReservationSource(reservation);
      continue;
    }
    if (field === "booking_source") data.booking_source = reservation.booking_source;
  }

  return { fields, data };
};

const buildReservationSnapshot = (reservation: {
  id: string;
  gite_id?: string | null;
  hote_nom?: string | null;
  date_entree: Date | string;
  date_sortie: Date | string;
  source_paiement?: string | null;
  airbnb_url?: string | null;
  commentaire?: string | null;
  origin_system?: string | null;
  origin_reference?: string | null;
  gite?: { nom?: string | null } | null;
}): IcalConflictSnapshot => ({
  reservation_id: reservation.id,
  gite_id: reservation.gite_id ?? null,
  gite_nom: reservation.gite?.nom?.trim() || null,
  hote_nom: toOptionalConflictText(reservation.hote_nom),
  date_entree: typeof reservation.date_entree === "string" ? reservation.date_entree.slice(0, 10) : toIsoDate(reservation.date_entree),
  date_sortie: typeof reservation.date_sortie === "string" ? reservation.date_sortie.slice(0, 10) : toIsoDate(reservation.date_sortie),
  source_paiement: toOptionalConflictText(reservation.source_paiement),
  airbnb_url: toOptionalConflictText(reservation.airbnb_url),
  commentaire: toOptionalConflictText(stripIcalToVerifyMarker(reservation.commentaire)),
  origin_system: toOptionalConflictText(reservation.origin_system),
  origin_reference: toOptionalConflictText(reservation.origin_reference),
});

const buildIncomingSnapshot = (reservation: ParsedIcalReservation): IcalConflictSnapshot => ({
  reservation_id: reservation.id,
  gite_id: reservation.gite_id,
  gite_nom: reservation.gite_nom,
  hote_nom: toOptionalConflictText(reservation.hote_nom),
  date_entree: reservation.date_entree,
  date_sortie: reservation.date_sortie,
  source_paiement: toOptionalConflictText(resolveReservationSource(reservation)),
  ...(reservation.booking_source ? { booking_source: reservation.booking_source } : {}),
  airbnb_url: toOptionalConflictText(reservation.airbnb_url),
  commentaire: null,
  origin_system: "ical",
  origin_reference: toOptionalConflictText(reservation.uid),
  source_type: toOptionalConflictText(reservation.source_type),
  final_source: toOptionalConflictText(reservation.booking_source ?? resolveReservationSource(reservation)),
  summary: toOptionalConflictText(reservation.summary),
  description: toOptionalConflictText(reservation.description),
});

const toOptionalConflictText = (value: string | null | undefined) => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

type ExistingIcalReservation = {
  id: string;
  gite_id: string;
  date_entree: Date;
  date_sortie: Date;
  airbnb_url: string | null;
  hote_nom: string | null;
  source_paiement: string | null;
  booking_source: string | null;
  commentaire: string | null;
  origin_system: string | null;
  origin_reference: string | null;
};

const reservationPeriodKey = (giteId: string, dateEntree: Date | string, dateSortie: Date | string) =>
  `${giteId}|${typeof dateEntree === "string" ? dateEntree.slice(0, 10) : toIsoDate(dateEntree)}|${
    typeof dateSortie === "string" ? dateSortie.slice(0, 10) : toIsoDate(dateSortie)
  }`;

const loadExistingIcalReservations = async (parsedReservations: ParsedIcalReservation[]) => {
  const valid = parsedReservations
    .map((reservation) => ({
      reservation,
      dateEntree: parseIsoDateToUtc(reservation.date_entree),
      dateSortie: parseIsoDateToUtc(reservation.date_sortie),
    }))
    .filter(
      (item): item is { reservation: ParsedIcalReservation; dateEntree: Date; dateSortie: Date } =>
        Boolean(item.dateEntree && item.dateSortie),
    );

  if (valid.length === 0) return [] as ExistingIcalReservation[];

  const firstDate = new Date(Math.min(...valid.map((item) => item.dateEntree.getTime())));
  const lastDate = new Date(Math.max(...valid.map((item) => item.dateSortie.getTime())));
  const existing = await prisma.reservation.findMany({
    where: {
      gite_id: { in: [...new Set(valid.map((item) => item.reservation.gite_id))] },
      OR: [
        {
          date_entree: { lt: lastDate },
          date_sortie: { gt: firstDate },
        },
        {
          origin_system: "ical",
          origin_reference: { in: [...new Set(valid.map((item) => item.reservation.uid))] },
        },
      ],
    },
    select: {
      airbnb_url: true,
      id: true,
      gite_id: true,
      hote_nom: true,
      source_paiement: true,
      booking_source: true,
      commentaire: true,
      date_entree: true,
      date_sortie: true,
      origin_system: true,
      origin_reference: true,
    },
  });

  return existing as ExistingIcalReservation[];
};

const buildIcalPreviewItems = async (parsedReservations: ParsedIcalReservation[]) => {
  const preview: IcalPreviewItem[] = [];
  const existingReservations = await loadExistingIcalReservations(parsedReservations);
  // Read deletions after the reservation query so a concurrent delete cannot
  // be absent from both snapshots.
  const deletedPeriods = await loadRecentlyDeletedIcalPeriods([...new Set(
    parsedReservations.filter(isAirbnbAvailabilityBlock).map((item) => item.gite_id),
  )]);
  const candidates = dedupeParsedReservations(parsedReservations.filter((item) =>
    !isAirbnbAvailabilityBlock(item) || !deletedPeriods.has(getReservationPeriodKey(item)),
  ));
  const byExactPeriod = new Map<string, ExistingIcalReservation>();
  const byIcalOrigin = new Map<string, ExistingIcalReservation>();
  const byGite = new Map<string, ExistingIcalReservation[]>();

  for (const existing of existingReservations) {
    byExactPeriod.set(reservationPeriodKey(existing.gite_id, existing.date_entree, existing.date_sortie), existing);
    if (existing.origin_system === "ical" && existing.origin_reference) {
      byIcalOrigin.set(`${existing.gite_id}|${existing.origin_reference}`, existing);
    }
    const giteReservations = byGite.get(existing.gite_id) ?? [];
    giteReservations.push(existing);
    byGite.set(existing.gite_id, giteReservations);
  }

  for (const reservation of candidates) {
    const finalSource = reservation.booking_source ?? resolveReservationSource(reservation);
    const dateEntree = parseIsoDateToUtc(reservation.date_entree);
    const dateSortie = parseIsoDateToUtc(reservation.date_sortie);
    if (!dateEntree || !dateSortie) continue;

    const exact = byExactPeriod.get(reservationPeriodKey(reservation.gite_id, dateEntree, dateSortie));

    if (exact) {
      const { fields } = buildUpdateData(exact, reservation);
      preview.push({
        ...reservation,
        final_source: finalSource,
        status: fields.length > 0 ? "existing_updatable" : "existing",
        existing_id: exact.id,
        conflict_id: null,
        update_fields: fields,
      });
      continue;
    }

    const modified = byIcalOrigin.get(`${reservation.gite_id}|${reservation.uid}`);

    if (modified) {
      const hasSameDates =
        toIsoDate(modified.date_entree) === reservation.date_entree && toIsoDate(modified.date_sortie) === reservation.date_sortie;
      if (!hasSameDates) {
        preview.push({
          ...reservation,
          final_source: finalSource,
          status: "conflict",
          existing_id: null,
          conflict_id: modified.id,
          conflict_reason: "modified",
          update_fields: [],
        });
        continue;
      }
    }

    const conflict = (byGite.get(reservation.gite_id) ?? []).find(
      (existing) => existing.date_entree < dateSortie && existing.date_sortie > dateEntree,
    );

    if (conflict) {
      preview.push({
        ...reservation,
        final_source: finalSource,
        status: "conflict",
        existing_id: null,
        conflict_id: conflict.id,
        conflict_reason: "overlap",
        update_fields: [],
      });
      continue;
    }

    preview.push({
      ...reservation,
      final_source: finalSource,
      status: "new",
      existing_id: null,
      conflict_id: null,
      update_fields: [],
    });
  }

  return preview;
};

const buildCounts = (preview: IcalPreviewItem[]) => {
  const counts = {
    new: 0,
    existing: 0,
    existing_updatable: 0,
    conflict: 0,
  };

  for (const item of preview) {
    counts[item.status] += 1;
  }

  return counts;
};

const loadParsedIcalReservations = async (onlyActive = true) => {
  const [sources, catalog] = await Promise.all([
    listIcalSources(onlyActive),
    listBookingChannels(),
  ]);
  const channelByType = new Map(catalog.channels.map(({ key }) => [bookingChannelMatchKey(key), key]));
  const errors: IcalSourceError[] = [];
  const parsed: ParsedIcalReservation[] = [];

  for (const source of sources) {
    try {
      const events = await fetchSourceReservations(source);
      const channel = channelByType.get(bookingChannelMatchKey(source.type));
      for (const event of events) {
        const legacySource = resolveReservationSource(event);
        // Preserve the existing Airbnb block handling and the historical declaration field.
        if (channel && channel !== "À préciser" && channel !== "Airbnb" &&
          channel !== getBookingSource({ source_paiement: legacySource })) event.booking_source = channel;
      }
      parsed.push(...events);
    } catch (error) {
      errors.push({
        source_id: source.id,
        gite_id: source.gite.id,
        gite_nom: source.gite.nom,
        url: source.url,
        message: error instanceof Error ? error.message : "Erreur iCal inconnue",
      });
    }
  }

  return {
    sources,
    errors,
    parsed,
  };
};

const buildIcalPreviewResult = async (loaded: Awaited<ReturnType<typeof loadParsedIcalReservations>>) => {
  const reservations = await buildIcalPreviewItems(loaded.parsed);
  return {
    fetched_sources: loaded.sources.length,
    parsed_events: reservations.length,
    errors: loaded.errors,
    reservations,
    counts: buildCounts(reservations),
  };
};

export const previewIcalReservations = async (): Promise<IcalPreviewResult> => {
  const loaded = await loadParsedIcalReservations(true);
  return buildIcalPreviewResult(loaded);
};

const toCreatePayload = (reservation: IcalPreviewItem, markForReview: boolean) => {
  const dateEntree = parseIsoDateToUtc(reservation.date_entree);
  const dateSortie = parseIsoDateToUtc(reservation.date_sortie);
  if (!dateEntree || !dateSortie) {
    throw new Error(`Dates invalides pour ${reservation.id}`);
  }

  const nights = Math.max(1, Math.round((dateSortie.getTime() - dateEntree.getTime()) / DAY_MS));
  return {
    gite_id: reservation.gite_id,
    placeholder_id: null,
    ...buildReservationOriginData({
      originSystem: "ical",
      originReference: reservation.uid || reservation.id,
      exportToIcal: false,
    }),
    hote_nom: toImportedReservationHostName(reservation.hote_nom),
    date_entree: dateEntree,
    date_sortie: dateSortie,
    nb_nuits: nights,
    nb_adultes: Math.max(1, Number(reservation.nb_adultes_habituel) || 1),
    prix_par_nuit: 0,
    prix_total: 0,
    source_paiement: resolveReservationSource(reservation),
    booking_source: reservation.booking_source,
    airbnb_url: reservation.airbnb_url,
    commentaire: markForReview ? ICAL_TO_VERIFY_MARKER : null,
    frais_optionnels_montant: 0,
    frais_optionnels_libelle: null,
    frais_optionnels_declares: false,
    options: "{}",
  };
};

type SyncOptions = {
  log_source?: "ical-manual" | "ical-cron" | "ical-startup";
  on_lock_acquired?: () => void;
};

type PumpFollowUpRunner = () => Promise<{
  created_count: number;
  updated_count: number;
  skipped_count: number;
  pump: {
    session_id: string | null;
    updated_at: string | null;
    reservation_count: number;
  };
}>;

const activeSyncPromises = new Map<string, Promise<IcalSyncResult>>();
let pumpFollowUpRunner: PumpFollowUpRunner = async () => {
  const { runPumpCronImport } = await import("./pumpCron.js");
  return runPumpCronImport("pump-ical-follow-up");
};

const buildAutoSyncMessage = (status: IcalAutoSyncStatus, summary?: IcalSyncResult | null) => {
  if (status === "skipped-disabled") return "Import iCal auto desactive.";
  if (status === "skipped-no-sources") return "Aucune source iCal active.";
  if (status === "skipped-recent") return "Import iCal recent deja effectue.";
  if (status === "shared-running") return "Import iCal deja en cours.";

  if (!summary) return "Import iCal termine.";
  if (summary.created_count <= 0 && summary.updated_count <= 0 && summary.deleted_count <= 0) return "iCal a jour.";

  const parts: string[] = [];
  if (summary.created_count > 0) parts.push(`${summary.created_count} ajout(s)`);
  if (summary.updated_count > 0) parts.push(`${summary.updated_count} mise(s) a jour`);
  if (summary.deleted_count > 0) parts.push(`${summary.deleted_count} suppression(s)`);
  return parts.join(", ");
};

const hasRecentIcalImportWithinGuardWindow = () => {
  const threshold = Date.now() - AUTO_SYNC_GUARD_WINDOW_MS;

  return readImportLog().some((entry) => {
    if (!AUTO_SYNC_LOG_SOURCES.has(String(entry.source ?? "").trim())) return false;
    const executedAt = Date.parse(String(entry.at ?? ""));
    return Number.isFinite(executedAt) && executedAt >= threshold;
  });
};

const hasNewAirbnbReservation = (result: IcalSyncResult) =>
  result.inserted_items.some((item) => normalizeSource(item.source) === "Airbnb");

const buildPumpFollowUpMessage = (summary: {
  created_count: number;
  updated_count: number;
  skipped_count: number;
  pump: {
    reservation_count: number;
  };
}) =>
  `Pump relancé: ${summary.created_count} création(s), ${summary.updated_count} mise(s) à jour, ${summary.skipped_count} ignorée(s), ${summary.pump.reservation_count} réservation(s) vues côté Pump.`;

const runPumpFollowUpIfNeeded = async (result: IcalSyncResult, enabled: boolean): Promise<IcalSyncResult> => {
  if (!enabled) {
    return result;
  }

  if (!hasNewAirbnbReservation(result)) {
    return result;
  }

  try {
    const pumpResult = await pumpFollowUpRunner();
    return {
      ...result,
      pump_follow_up: {
        source: "pump-ical-follow-up",
        status: "success",
        message: buildPumpFollowUpMessage(pumpResult),
        created_count: pumpResult.created_count,
        updated_count: pumpResult.updated_count,
        skipped_count: pumpResult.skipped_count,
        reservation_count: pumpResult.pump.reservation_count,
        updated_at: pumpResult.pump.updated_at,
        session_id: pumpResult.pump.session_id,
      },
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Le cycle Pump auto a échoué après la synchronisation iCal.";
    // eslint-disable-next-line no-console
    console.error("[ical-sync] Pump follow-up failed:", message);
    return {
      ...result,
      pump_follow_up: {
        source: "pump-ical-follow-up",
        status: "error",
        message,
        created_count: 0,
        updated_count: 0,
        skipped_count: 0,
        reservation_count: 0,
        updated_at: null,
        session_id: null,
      },
    };
  }
};

const syncMissingReservationsToVerify = async (loaded: Awaited<ReturnType<typeof loadParsedIcalReservations>>) => {
  const giteIds = [...new Set(loaded.sources.map((source) => source.gite_id))];
  if (giteIds.length === 0) {
    syncIcalConflictRecords([]);
    return { marked_count: 0, cleared_count: 0, deleted_count: 0, deleted_items: [] };
  }

  const parsedPeriodKeys = new Set(
    loaded.parsed.map((item) =>
      getReservationPeriodKey({
        gite_id: item.gite_id,
        date_entree: item.date_entree,
        date_sortie: item.date_sortie,
      })
    )
  );
  const parsedPeriodsByGite = new Map<string, Array<{ date_entree: string; date_sortie: string }>>();
  for (const item of loaded.parsed) {
    const current = parsedPeriodsByGite.get(item.gite_id) ?? [];
    current.push({
      date_entree: item.date_entree,
      date_sortie: item.date_sortie,
    });
    parsedPeriodsByGite.set(item.gite_id, current);
  }

  const sourceByGite = new Map<string, Set<string>>();
  for (const source of loaded.sources) {
    const current = sourceByGite.get(source.gite_id) ?? new Set<string>();
    current.add(normalizeSource(source.type));
    sourceByGite.set(source.gite_id, current);
  }

  const todayUtc = parseIsoDateToUtc(toIsoDate(new Date())) ?? new Date();
  const existingReservations = await prisma.reservation.findMany({
    where: {
      gite_id: { in: giteIds },
      date_sortie: { gte: todayUtc },
    },
    select: {
      id: true,
      gite_id: true,
      hote_nom: true,
      date_entree: true,
      date_sortie: true,
      origin_system: true,
      origin_reference: true,
      export_to_ical: true,
      source_paiement: true,
      commentaire: true,
      telephone: true,
      email: true,
      prix_total: true,
      prix_par_nuit: true,
      gite: {
        select: {
          nom: true,
        },
      },
    },
  });

  let marked_count = 0;
  let cleared_count = 0;
  const deleted_count = 0;
  const deleted_items: Array<{ giteName: string; giteId: string; checkIn: string; checkOut: string; source: string }> = [];
  const conflictDrafts: IcalConflictDraft[] = [];
  const parsedByOriginReference = new Map<string, ParsedIcalReservation>();
  for (const item of loaded.parsed) {
    const uid = toOptionalConflictText(item.uid);
    if (!uid) continue;
    parsedByOriginReference.set(`${item.gite_id}|${uid}`, item);
  }

  for (const reservation of existingReservations) {
    const giteId = reservation.gite_id;
    if (!giteId) continue;

    const managedSources = sourceByGite.get(giteId);
    if (!managedSources || managedSources.size === 0) continue;

    const normalizedSource = normalizeSource(String(reservation.source_paiement ?? ""));
    const platformManagedByIcal = isPlatformSource(normalizedSource) && managedSources.has(normalizedSource);
    const originSystem = getReservationOriginSystem(reservation);
    if (originSystem === "what-today") {
      continue;
    }
    if (originSystem === "app" && !platformManagedByIcal) {
      continue;
    }

    const hasMarker = hasIcalToVerifyMarker(reservation.commentaire);
    const likelyManagedByIcal =
      originSystem === "ical" ||
      hasMarker ||
      managedSources.has(normalizedSource) ||
      (normalizedSource === DEFAULT_SOURCE && isUnknownHostName(reservation.hote_nom));
    if (!likelyManagedByIcal) continue;

    const originReference = toOptionalConflictText((reservation as { origin_reference?: string | null }).origin_reference);
    const parsedByOrigin =
      originReference && reservation.gite_id ? parsedByOriginReference.get(`${reservation.gite_id}|${originReference}`) ?? null : null;
    if (parsedByOrigin) {
      const currentCheckIn = toIsoDate(reservation.date_entree);
      const currentCheckOut = toIsoDate(reservation.date_sortie);
      if (currentCheckIn !== parsedByOrigin.date_entree || currentCheckOut !== parsedByOrigin.date_sortie) {
        const draftBase = {
          type: "modified" as const,
          reservation_id: reservation.id,
          gite_id: reservation.gite_id,
          reservation_snapshot: buildReservationSnapshot({
            ...reservation,
            origin_reference: originReference,
          }),
          incoming_snapshot: buildIncomingSnapshot(parsedByOrigin),
        };
        conflictDrafts.push({
          ...draftBase,
          fingerprint: buildIcalConflictFingerprint(draftBase),
        });
      }
      continue;
    }

    const periodKey = getReservationPeriodKey({
      gite_id: giteId,
      date_entree: toIsoDate(reservation.date_entree),
      date_sortie: toIsoDate(reservation.date_sortie),
    });
    const shouldBeMarked = !parsedPeriodKeys.has(periodKey);
    const reservationCheckIn = toIsoDate(reservation.date_entree);
    const reservationCheckOut = toIsoDate(reservation.date_sortie);
    if (!shouldBeMarked) continue;

    const draftBase = {
      type: "deleted" as const,
      reservation_id: reservation.id,
      gite_id: reservation.gite_id,
      reservation_snapshot: buildReservationSnapshot({
        ...reservation,
        origin_reference: originReference,
      }),
      incoming_snapshot: null,
    };
    conflictDrafts.push({
      ...draftBase,
      fingerprint: buildIcalConflictFingerprint(draftBase),
    });
    marked_count += 1;
  }

  syncIcalConflictRecords(conflictDrafts);

  return { marked_count, cleared_count, deleted_count, deleted_items };
};

const runSync = async (markNewReservationsForReview: boolean): Promise<IcalSyncResult> => {
  const loaded = await loadParsedIcalReservations(true);
  const preview = await buildIcalPreviewResult(loaded);
  let created_count = 0;
  let updated_count = 0;
  let deleted_count = 0;
  const inserted_items: IcalSyncResult["inserted_items"] = [];
  const updated_items: IcalSyncResult["updated_items"] = [];
  const deleted_items: IcalSyncResult["deleted_items"] = [];
  const per_gite: IcalSyncResult["per_gite"] = {};

  const markPerGite = (giteName: string, field: "inserted" | "updated" | "skipped") => {
    const key = giteName || "Gîte inconnu";
    const current = per_gite[key] ?? { inserted: 0, updated: 0, skipped: 0 };
    current[field] += 1;
    per_gite[key] = current;
  };

  for (const item of preview.reservations) {
    if (item.status === "new") {
      const touristTax = await newReservationTouristTax(item.gite_id, item.final_source);
      const reservation = await prisma.reservation.create({
        data: {
          ...toCreatePayload(item, markNewReservationsForReview),
          options: encodeJsonField(touristTax ? { tourist_tax: touristTax } : {}),
        },
      });
      created_count += 1;
      inserted_items.push({
        reservationId: reservation.id,
        giteName: item.gite_nom,
        giteId: item.gite_id,
        checkIn: item.date_entree,
        checkOut: item.date_sortie,
        source: item.final_source,
      });
      markPerGite(item.gite_nom, "inserted");
      continue;
    }

    if (item.status === "existing_updatable" && item.existing_id) {
      const existing = await prisma.reservation.findUnique({
        where: { id: item.existing_id },
        select: {
          airbnb_url: true,
          id: true,
          hote_nom: true,
          source_paiement: true,
          booking_source: true,
          origin_system: true,
          origin_reference: true,
          commentaire: true,
        },
      });
      if (!existing) continue;

      const { data } = buildUpdateData(existing, item);
      if (Object.keys(data).length === 0) {
        markPerGite(item.gite_nom, "skipped");
        continue;
      }

      await prisma.reservation.update({ where: { id: existing.id }, data });
      updated_count += 1;
      markPerGite(item.gite_nom, "updated");
      updated_items.push({
        reservationId: existing.id,
        giteName: item.gite_nom,
        giteId: item.gite_id,
        checkIn: item.date_entree,
        checkOut: item.date_sortie,
        source: item.final_source,
        updatedFields: item.update_fields,
      });
      continue;
    }

    markPerGite(item.gite_nom, "skipped");
  }

  const toVerifySync = await syncMissingReservationsToVerify({ ...loaded, parsed: dedupeParsedReservations(loaded.parsed) });
  deleted_count = toVerifySync.deleted_count;
  deleted_items.push(...toVerifySync.deleted_items);

  const skipped_count = preview.counts.existing + preview.counts.conflict;
  return {
    ...preview,
    created_count,
    updated_count,
    deleted_count,
    skipped_count,
    per_gite,
    inserted_items,
    updated_items,
    deleted_items,
    to_verify_marked_count: toVerifySync.marked_count + (markNewReservationsForReview ? created_count : 0),
    to_verify_cleared_count: toVerifySync.cleared_count,
  };
};

export const syncIcalReservations = async (options?: SyncOptions): Promise<IcalSyncResult> => {
  const organizationId = getOrganizationId();
  const activeSyncPromise = activeSyncPromises.get(organizationId);
  if (activeSyncPromise) return activeSyncPromise;

  // The in-process promise protects concurrent HTTP requests. The lock file
  // extends that protection to the scheduler and other Alwaysdata processes.
  if (!acquireIcalCronLock()) {
    throw new IcalSyncAlreadyRunningError();
  }

  try {
    options?.on_lock_acquired?.();
  } catch (error) {
    releaseIcalCronLock();
    throw error;
  }

  const syncPromise = (async () => {
    try {
      const config = readIcalCronConfig();
      const synced = await runSync(config.mark_new_reservations_for_review);
      const result = await runPumpFollowUpIfNeeded(synced, config.auto_run_pump_for_new_airbnb_ical);

      if (options?.log_source) {
        try {
          appendImportLog(
            buildImportLogEntry({
              source: options.log_source,
              status: "success",
              selectionCount: result.counts.new + result.counts.existing_updatable,
              inserted: result.created_count,
              updated: result.updated_count,
              deleted: result.deleted_count,
              skipped: {
                unknown: result.skipped_count,
              },
              perGite: result.per_gite,
              insertedItems: result.inserted_items,
              updatedItems: result.updated_items,
              deletedItems: result.deleted_items,
            })
          );
        } catch (error) {
          // eslint-disable-next-line no-console
          console.error("[ical-sync] Failed to write import log:", error instanceof Error ? error.message : error);
        }
      }

      return result;
    } catch (error) {
      if (options?.log_source) {
        try {
          appendImportLog(
            buildImportLogEntry({
              source: options.log_source,
              status: "error",
              errorMessage: error instanceof Error ? error.message : "Erreur inconnue lors de la synchronisation iCal.",
              selectionCount: 0,
              inserted: 0,
              updated: 0,
              skipped: {
                unknown: 0,
              },
            })
          );
        } catch (logError) {
          // eslint-disable-next-line no-console
          console.error("[ical-sync] Failed to write import log:", logError instanceof Error ? logError.message : logError);
        }
      }

      throw error;
    }
  })().finally(() => {
    activeSyncPromises.delete(organizationId);
    releaseIcalCronLock();
  });

  activeSyncPromises.set(organizationId, syncPromise);
  return syncPromise;
};

export const runAppLoadIcalSync = async (): Promise<IcalAutoSyncResponse> => {
  if (!readIcalCronConfig().auto_sync_on_app_load) {
    return {
      status: "skipped-disabled",
      summary: null,
      message: buildAutoSyncMessage("skipped-disabled"),
    };
  }

  const activeSources = await listIcalSources(true);
  if (activeSources.length === 0) {
    return {
      status: "skipped-no-sources",
      summary: null,
      message: buildAutoSyncMessage("skipped-no-sources"),
    };
  }

  const activeSyncPromise = activeSyncPromises.get(getOrganizationId());
  if (activeSyncPromise) {
    const summary = await activeSyncPromise;
    return {
      status: "shared-running",
      summary,
      message: buildAutoSyncMessage("shared-running", summary),
    };
  }

  if (hasRecentIcalImportWithinGuardWindow()) {
    return {
      status: "skipped-recent",
      summary: null,
      message: buildAutoSyncMessage("skipped-recent"),
    };
  }

  let summary: IcalSyncResult;
  try {
    summary = await syncIcalReservations({ log_source: "ical-startup" });
  } catch (error) {
    if (error instanceof IcalSyncAlreadyRunningError) {
      return {
        status: "shared-running",
        summary: null,
        message: buildAutoSyncMessage("shared-running"),
      };
    }
    throw error;
  }
  return {
    status: "success",
    summary,
    message: buildAutoSyncMessage("success", summary),
  };
};

type ScheduledIcalSyncRun = {
  status: "success" | "skipped-disabled" | "skipped-running";
  result: IcalSyncResult | null;
};

export const runScheduledIcalSync = async (options?: { source?: "ical-cron" }): Promise<ScheduledIcalSyncRun> => {
  const source = options?.source ?? "ical-cron";

  if (!readIcalCronConfig().enabled) {
    return { status: "skipped-disabled", result: null };
  }

  try {
    const result = await syncIcalReservations({
      log_source: source,
      on_lock_acquired: () => {
        updateIcalCronRunState({
          running: true,
          last_started_at: new Date().toISOString(),
          last_status: "running",
          last_error: null,
        });
      },
    });
    const finishedAt = new Date().toISOString();
    updateIcalCronRunState({
      running: false,
      last_run_at: finishedAt,
      last_success_at: finishedAt,
      last_status: "success",
      last_error: null,
    });
    return {
      status: "success",
      result,
    };
  } catch (error) {
    if (error instanceof IcalSyncAlreadyRunningError) {
      return { status: "skipped-running", result: null };
    }
    const finishedAt = new Date().toISOString();
    const message = error instanceof Error ? error.message : "Erreur inconnue lors de la synchronisation iCal.";
    updateIcalCronRunState({
      running: false,
      last_run_at: finishedAt,
      last_status: "error",
      last_error: message,
    });
    throw error;
  }
};

export const updateIcalSyncCronConfig = async (patch: Partial<IcalCronConfig>) => {
  const config = mergeIcalCronConfig(readIcalCronConfig(), patch);
  writeIcalCronConfig(config);
  return config;
};

export const getIcalSyncCronConfig = () => readIcalCronConfig();

export const setPumpFollowUpRunnerForTests = (runner: PumpFollowUpRunner | null) => {
  pumpFollowUpRunner =
    runner ??
    (async () => {
      const { runPumpCronImport } = await import("./pumpCron.js");
      return runPumpCronImport("pump-ical-follow-up");
    });
};

export const getIcalCronState = (): IcalCronState => {
  const persistedState = readIcalCronRunState();
  const running = persistedState.running || activeSyncPromises.has(getOrganizationId());

  return {
    config: getIcalSyncCronConfig(),
    scheduler: "external",
    running,
    last_run_at: persistedState.last_run_at,
    last_success_at: persistedState.last_success_at,
    last_status: persistedState.last_status,
    last_error: persistedState.last_error,
    last_result: null,
  };
};
