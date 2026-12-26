import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { env } from "../config/env.js";
import { extractPumpReservationsFromSession } from "./pumpAutomationExtraction.js";
import { getOrganizationId, HISTORICAL_ORGANIZATION_ID } from "./organizationContext.js";
import { organizationDataPath } from "./organizationFiles.js";

export const IMPORT_LOG_LIMIT = 20;
const importLogFile = () => organizationDataPath("import-log.json");
const PUMP_SESSIONS_INDEX_FILE = path.join(env.DATA_DIR, "pump", "sessions", "index.json");

type ImportLogEntryInput = {
  source: string;
  status?: "success" | "error";
  errorMessage?: string | null;
  selectionCount: number;
  inserted: number;
  updated: number;
  deleted?: number;
  skipped?: {
    duplicate?: number;
    invalid?: number;
    outsideYear?: number;
    unknown?: number;
  };
  perGite?: Record<string, { inserted?: number; updated?: number; skipped?: number }>;
  insertedItems?: Array<{
    reservationId?: string;
    giteName?: string;
    giteId?: string;
    checkIn?: string;
    checkOut?: string;
    source?: string;
  }>;
  updatedItems?: Array<{
    reservationId?: string;
    giteName?: string;
    giteId?: string;
    checkIn?: string;
    checkOut?: string;
    source?: string;
    updatedFields?: string[];
  }>;
  deletedItems?: Array<{
    giteName?: string;
    giteId?: string;
    checkIn?: string;
    checkOut?: string;
    source?: string;
  }>;
};

export type ImportLogEntry = {
  id: string;
  at: string;
  source: string;
  status: "success" | "error";
  errorMessage: string | null;
  selectionCount: number | null;
  inserted: number;
  updated: number;
  deleted: number;
  skipped: {
    duplicate: number;
    invalid: number;
    outsideYear: number;
    unknown: number;
  };
  perGite: Record<string, { inserted: number; updated: number; skipped: number }>;
  insertedItems: Array<{
    reservationId?: string;
    giteName: string;
    giteId: string;
    checkIn: string;
    checkOut: string;
    source: string;
  }>;
  updatedItems: Array<{
    reservationId?: string;
    giteName: string;
    giteId: string;
    checkIn: string;
    checkOut: string;
    source: string;
    updatedFields: string[];
  }>;
  deletedItems: Array<{
    giteName: string;
    giteId: string;
    checkIn: string;
    checkOut: string;
    source: string;
  }>;
};

type PumpSessionRecord = {
  sessionId: string;
  status: string;
  createdAt?: string;
  updatedAt?: string;
  storageDir?: string;
  lastError?: string | null;
  reservationCount?: number;
};

type PumpSessionsRegistry = {
  sessions?: Record<string, PumpSessionRecord>;
};

const legacyPumpCounts = new Map<string, number>();
const getPumpCountKey = (session: PumpSessionRecord) => JSON.stringify([session.sessionId, session.updatedAt, session.storageDir]);

const toNumber = (value: unknown) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.round(parsed));
};

const normalizeStatus = (value: unknown): "success" | "error" => {
  const normalized = String(value ?? "").trim().toLowerCase();
  return normalized === "error" ? "error" : "success";
};

export const readImportLog = (): ImportLogEntry[] => {
  const file = importLogFile();
  if (!fs.existsSync(file)) return [];

  try {
    const raw = fs.readFileSync(file, "utf-8");
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ImportLogEntry[]) : [];
  } catch {
    return [];
  }
};

const parseIsoTime = (value: string | null | undefined) => {
  if (!value) return 0;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
};

const hasTraceablePumpSessionStatus = (value: string | null | undefined) => {
  const normalized = String(value ?? "").trim().toLowerCase();
  return ["completed", "failed", "stopped", "cancelled", "canceled", "timed_out"].includes(normalized);
};

const isPumpSessionErrorStatus = (value: string | null | undefined) => {
  const normalized = String(value ?? "").trim().toLowerCase();
  return ["failed", "stopped", "cancelled", "canceled", "timed_out"].includes(normalized);
};

const getRecordedPumpCount = (session: PumpSessionRecord) =>
  session.reservationCount ?? legacyPumpCounts.get(getPumpCountKey(session)) ?? null;

export const buildPumpSessionImportLogEntry = (
  session: PumpSessionRecord,
  reservationCount = getRecordedPumpCount(session)
): ImportLogEntry | null => {
  if (!session.sessionId || !hasTraceablePumpSessionStatus(session.status)) return null;

  const at = session.updatedAt || session.createdAt;
  if (!at) return null;

  const errorStatus = isPumpSessionErrorStatus(session.status);
  const normalizedReservationCount = reservationCount == null ? null : toNumber(reservationCount);

  return {
    id: `pump-refresh:${session.sessionId}`,
    at,
    source: "pump-refresh",
    status: errorStatus ? "error" : "success",
    errorMessage:
      errorStatus
        ? String(session.lastError ?? "").trim() || `Le refresh Pump s'est terminé avec le statut ${session.status}.`
        : null,
    selectionCount: errorStatus ? normalizedReservationCount ?? 0 : normalizedReservationCount,
    inserted: 0,
    updated: 0,
    deleted: 0,
    skipped: {
      duplicate: 0,
      invalid: 0,
      outsideYear: 0,
      unknown: 0,
    },
    perGite: {},
    insertedItems: [],
    updatedItems: [],
    deletedItems: [],
  };
};

const readPumpSessions = (): Record<string, PumpSessionRecord> => {
  if (getOrganizationId() !== HISTORICAL_ORGANIZATION_ID) return {};
  try {
    const raw = fs.readFileSync(PUMP_SESSIONS_INDEX_FILE, "utf-8");
    const parsed = JSON.parse(raw) as PumpSessionsRegistry;
    return parsed.sessions ?? {};
  } catch {
    return {};
  }
};

export const readTraceabilityLog = (): ImportLogEntry[] => {
  const pumpEntries = Object.values(readPumpSessions())
    .map((session) => buildPumpSessionImportLogEntry(session))
    .filter((entry): entry is ImportLogEntry => entry !== null);
  return [...readImportLog(), ...pumpEntries].sort((left, right) => parseIsoTime(right.at) - parseIsoTime(left.at));
};

export const readPumpImportReservationCount = (sessionId: string): number | null | undefined => {
  const session = readPumpSessions()[sessionId];
  if (session?.sessionId !== sessionId || !buildPumpSessionImportLogEntry(session) || isPumpSessionErrorStatus(session.status)) {
    return undefined;
  }
  const existing = getRecordedPumpCount(session);
  if (existing != null) return existing;
  if (!session.storageDir || !fs.existsSync(path.join(session.storageDir, "metadata.json"))) return null;

  try {
    const count = extractPumpReservationsFromSession(session.storageDir).reservations.length;
    if (legacyPumpCounts.size >= IMPORT_LOG_LIMIT) {
      const oldest = legacyPumpCounts.keys().next();
      if (!oldest.done) legacyPumpCounts.delete(oldest.value);
    }
    legacyPumpCounts.set(getPumpCountKey(session), count);
    return count;
  } catch {
    return null;
  }
};

export const writeImportLog = (entries: ImportLogEntry[]) => {
  fs.writeFileSync(importLogFile(), JSON.stringify(entries, null, 2), "utf-8");
};

export const buildImportLogEntry = (input: ImportLogEntryInput): ImportLogEntry => {
  const sanitizeItems = (
    items:
      | Array<{
          reservationId?: string;
          giteName?: string;
          giteId?: string;
          checkIn?: string;
          checkOut?: string;
          source?: string;
          updatedFields?: string[];
        }>
      | undefined
  ) =>
    Array.isArray(items)
      ? items.map((item) => ({
          ...(item.reservationId ? { reservationId: item.reservationId } : {}),
          giteName: String(item.giteName ?? "").trim(),
          giteId: String(item.giteId ?? "").trim(),
          checkIn: String(item.checkIn ?? "").trim(),
          checkOut: String(item.checkOut ?? "").trim(),
          source: String(item.source ?? "").trim(),
          updatedFields: Array.isArray(item.updatedFields)
            ? item.updatedFields.map((field) => String(field ?? "").trim()).filter(Boolean)
            : [],
        }))
      : [];

  const insertedItems = sanitizeItems(input.insertedItems);
  const updatedItems = sanitizeItems(input.updatedItems);
  const deletedItems = sanitizeItems(input.deletedItems).map((item) => ({
    giteName: item.giteName,
    giteId: item.giteId,
    checkIn: item.checkIn,
    checkOut: item.checkOut,
    source: item.source,
  }));

  const normalizedPerGite: ImportLogEntry["perGite"] = {};
  for (const [key, value] of Object.entries(input.perGite ?? {})) {
    normalizedPerGite[key] = {
      inserted: toNumber(value?.inserted),
      updated: toNumber(value?.updated),
      skipped: toNumber(value?.skipped),
    };
  }

  return {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    source: String(input.source || "import").trim() || "import",
    status: normalizeStatus(input.status),
    errorMessage: String(input.errorMessage ?? "").trim() || null,
    selectionCount: toNumber(input.selectionCount),
    inserted: toNumber(input.inserted),
    updated: toNumber(input.updated),
    deleted: toNumber(input.deleted),
    skipped: {
      duplicate: toNumber(input.skipped?.duplicate),
      invalid: toNumber(input.skipped?.invalid),
      outsideYear: toNumber(input.skipped?.outsideYear),
      unknown: toNumber(input.skipped?.unknown),
    },
    perGite: normalizedPerGite,
    insertedItems,
    updatedItems,
    deletedItems,
  };
};

export const appendImportLog = (entry: ImportLogEntry) => {
  const log = readImportLog();
  log.unshift(entry);
  const trimmed = log.slice(0, IMPORT_LOG_LIMIT);
  writeImportLog(trimmed);
  return trimmed;
};
