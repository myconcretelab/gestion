import {
  bookingChannelCreateSchema,
  bookingChannelMatchKey,
  bookingChannelUpdateSchema,
  bookingEmailTemplateKeys,
  bookingSourceSchema,
  type BookingChannelsResponse,
} from "@contrats/shared";
import { createBookingChannel, listBookingChannelDefaults, listBookingChannels, readBookingSourceColors, updateBookingChannel } from "../services/bookingChannels.js";
import { touristTaxCollectionResponse, saveTouristTaxCollectionSettings } from "../services/touristTaxCollection.js";
import { previewTouristTaxReapply, applyTouristTaxReapply } from "../modules/touristTax/collectionReapply.js";
import {
  readReservationPaymentSettings,
  saveGeneralReservationPaymentSettings,
  saveReservationPaymentSettings,
} from "../services/reservationPaymentSettings.js";
import { partialInputSchema } from "../utils/validation.js";
import { Router } from "express";
import { preserveOwnerNotificationRules } from "../services/ownerNotificationSettings.js";
import { z } from "zod";
import prisma from "../db/prisma.js";
import {
  readPumpImportReservationCount,
  readTraceabilityLog,
  IMPORT_LOG_LIMIT,
} from "../services/importLog.js";
import {
  IcalSyncAlreadyRunningError,
  getIcalSyncCronConfig,
  getIcalCronState,
  listIcalSources,
  previewIcalReservations,
  runAppLoadIcalSync,
  runScheduledIcalSync,
  syncIcalReservations,
  updateIcalSyncCronConfig,
} from "../services/icalSync.js";
import { getIcalExportWindowStart, listIcalExportFeeds } from "../services/icalExport.js";
import type { IcalCronConfig } from "../services/icalCronSettings.js";
import {
  getPumpLatestReservations,
  getPumpRefreshStatus,
  normalizePumpReservation,
  triggerPumpRefresh,
} from "../services/pumpClient.js";
import {
  exportPersistedPumpSession,
  getPumpAutomationConfig,
  importPersistedPumpSession,
  importPumpAutomationConfig,
  testPumpAutomationConnection,
  testPumpAutomationScrollTarget,
  updatePumpAutomationConfig,
} from "../services/pumpAutomation.js";
import type { PumpAutomationConfig } from "../services/pumpAutomationConfig.js";
import {
  buildReservationsPreview,
  importPreviewReservations,
} from "../services/reservationImports.js";
import {
  getPumpCronState,
  runPumpCronImport,
  updatePumpCronConfig,
} from "../services/pumpCron.js";
import type { PumpCronConfig } from "../services/pumpCronSettings.js";
import {
  getPumpConnectionHealth,
  syncPumpHealthAlerts,
} from "../services/pumpHealth.js";
import {
  cancelPumpSessionCapture,
  getPumpSessionCaptureStatus,
  startPumpSessionCapture,
} from "../services/pumpSessionCapture.js";
import {
  cancelPumpSessionRenewal,
  getPumpSessionRenewalStatus,
  startPumpSessionRenewal,
  submitPumpSessionRenewalSmsCode,
} from "../services/pumpSessionRenewal.js";

import {
  listDeclarationSources,
  mergeSourceColorSettings,
  readSourceColorSettings,
  writeSourceColorSettings,
} from "../services/sourceColorSettings.js";
import {
  buildDefaultSmsTextSettings,
  mergeSmsTextSettings,
  readSmsTextSettings,
  writeSmsTextSettings,
} from "../services/smsTextSettings.js";
import {
  buildDocumentEmailTextSettingsResponse,
  mergeDocumentEmailTemplateSettings,
  readDocumentEmailTemplateSettings,
  writeDocumentEmailTemplateSettings,
} from "../services/documentEmailTemplateSettings.js";
import { versionDocumentEmailTemplates } from "../services/contentTemplateVersions.js";
import {
  buildDefaultTelegramNotificationConfig,
  buildTelegramNotificationState,
  mergeTelegramNotificationConfig,
  readTelegramNotificationConfig,
  resolveTelegramNotificationRecipients,
  writeTelegramNotificationConfig,
  type TelegramNotificationConfig,
} from "../services/telegramNotifications.js";
import {
  getMessageChannelAvailability,
  listMessageChannels,
  sendMessage,
} from "../services/messageChannels/index.js";
import {
  getDailyReservationEmailState,
  runDailyReservationEmail,
  updateDailyReservationEmailConfig,
} from "../services/dailyReservationEmail.js";
import type { DailyReservationEmailConfig } from "../services/dailyReservationEmailSettings.js";
import {
  getSmartlifeAutomationState,
  listSmartlifeDevicesForSettings,
  runSmartlifeAutomation,
  sendSmartlifeTestCommand,
  updateSmartlifeAutomationConfig,
} from "../services/smartlifeAutomation.js";
import type { SmartlifeAutomationConfig } from "../services/smartlifeSettings.js";
import {
  buildServerSecuritySettingsState,
  getAuthenticatedAppUser,
  isServerAuthRequired,
  getServerAuthSessionIdFromRequest,
  setServerAuthCookie,
  updateServerSecuritySettings,
} from "../services/serverAuth.js";
import {
  getCronTriggerToken,
  hasValidCronTriggerToken,
} from "../utils/cronTriggerAuth.js";
import {
  generateIcalExportToken,
  shouldExportReservationToIcal,
} from "../utils/reservationOrigin.js";
import { pumpAutomationSourceTypes } from "../services/pumpSources.js";
import {
  getOperationsCalendarSettings,
  resetOperationsCalendarToken,
} from "../services/operationsCalendarSettings.js";
import { API_TOKEN_SCOPES, createApiToken, listApiTokens, revokeApiToken } from "../services/apiTokens.js";

const router = Router();

const emptyStringToNull = (value: unknown) => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
};

const sourcePayloadSchema = z.object({
  gite_id: z.string().trim().min(1),
  type: z.string().trim().min(1),
  url: z.string().trim().url("URL iCal invalide."),
  include_summary: z
    .preprocess(emptyStringToNull, z.string().trim().nullable())
    .optional()
    .default(null),
  exclude_summary: z
    .preprocess(emptyStringToNull, z.string().trim().nullable())
    .optional()
    .default(null),
  is_active: z.boolean().optional().default(true),
});
const sourceImportItemSchema = sourcePayloadSchema.extend({
  id: z.string().trim().min(1).optional(),
  ordre: z.coerce.number().int().min(0).optional(),
  gite_nom: z
    .preprocess(emptyStringToNull, z.string().trim().nullable())
    .optional(),
  gite_prefixe: z
    .preprocess(emptyStringToNull, z.string().trim().nullable())
    .optional(),
});
const sourceImportSchema = z.object({
  sources: z.array(sourceImportItemSchema).min(1),
  gite_mapping: z
    .record(z.string().trim().min(1), z.string().trim().min(1))
    .optional(),
});

const cronConfigSchema = z
  .object({
    enabled: z.boolean(),
    auto_sync_on_app_load: z.boolean().optional(),
    auto_run_pump_for_new_airbnb_ical: z.boolean().optional(),
    mark_new_reservations_for_review: z.boolean().optional(),
  })
  .passthrough()
  .transform(
    (payload): IcalCronConfig => ({
      enabled: payload.enabled,
      auto_sync_on_app_load: payload.auto_sync_on_app_load ?? false,
      auto_run_pump_for_new_airbnb_ical:
        payload.auto_run_pump_for_new_airbnb_ical ?? false,
      mark_new_reservations_for_review: payload.mark_new_reservations_for_review ?? false,
    }),
  );
const cronImportSchema = z.union([
  cronConfigSchema,
  z.object({ config: cronConfigSchema }),
]);
const pumpCronConfigSchema = z.object({
  enabled: z.boolean(),
  interval_days: z.number().int().min(1).max(30),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  run_on_start: z.boolean().optional(),
});
const pumpAutomationConfigSchema = z.object({
  sourceType: z.enum(pumpAutomationSourceTypes).default("airbnb"),
  baseUrl: z.string().trim().url("URL Pump invalide."),
  username: z.string().trim().default(""),
  authMode: z
    .enum(["persisted-only", "legacy-auto-login"])
    .default("persisted-only"),
  hasOTP: z.boolean().default(false),
  persistSession: z.boolean().default(true),
  manualScrollMode: z.boolean().default(false),
  manualScrollDuration: z.number().int().min(0).max(600000).default(20000),
  scrollSelector: z.string().trim().min(1, "scrollSelector est requis."),
  scrollCount: z.number().int().min(1).max(500).default(5),
  scrollDistance: z.number().int().min(1).max(20000).default(500),
  scrollDelay: z.number().int().min(0).max(120000).default(1000),
  waitBeforeScroll: z.number().int().min(0).max(120000).default(2000),
  outputFolder: z.string().trim().default(""),
  loginStrategy: z.enum(["simple", "multi-step"]).default("simple"),
  filterRules: z
    .object({
      inclusive: z
        .array(
          z.object({
            type: z.string().trim().min(1),
            pattern: z.string().optional(),
            negate: z.boolean().optional(),
          }),
        )
        .default([]),
      exclusive: z
        .array(
          z.object({
            type: z.string().trim().min(1),
            pattern: z.string().optional(),
            negate: z.boolean().optional(),
          }),
        )
        .default([]),
    })
    .default({ inclusive: [], exclusive: [] }),
  advancedSelectors: z.object({
    usernameInput: z.string().trim().min(1),
    passwordInput: z.string().trim().min(1),
    submitButton: z.string().trim().min(1),
    emailFirstButton: z.string().trim().min(1),
    continueAfterUsernameButton: z.string().trim().min(1),
    finalSubmitButton: z.string().trim().min(1),
    accountChooserContinueButton: z.string().trim().min(1),
    calendarSourceCard: z.string().trim().min(1),
    calendarSourceEditButton: z.string().trim().min(1),
    calendarSourceRefreshButton: z.string().trim().min(1),
    calendarSourceUrlField: z.string().trim().min(1),
    calendarSourceCloseButton: z.string().trim().min(1),
  }),
});
const pumpAutomationConfigImportSchema = z.object({
  config: z.any(),
});
const pumpStorageStateImportSchema = z.object({
  storageState: z.any(),
  filename: z.string().trim().optional(),
});
const pumpSessionRenewalSubmitCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{4,10}$/, "Le code SMS doit contenir entre 4 et 10 chiffres."),
});

const sourceColorSettingsSchema = z.object({
  colors: z
    .record(
      z.string().trim().min(1),
      z
        .string()
        .trim()
        .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/),
    )
    .default({}),
});
const smsTextSettingsSchema = z.object({
  texts: z
    .array(
      z.object({
        id: z
          .preprocess(emptyStringToNull, z.string().trim().nullable())
          .optional(),
        title: z.string().trim().min(1),
        text: z.string().trim().min(1),
      }),
    )
    .default([]),
});
const documentEmailTextTemplateSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20_000),
});
const documentEmailTextSettingsSchema = z.object({
  ...Object.fromEntries(bookingEmailTemplateKeys.map(key => [key, documentEmailTextTemplateSchema.optional()])),
  contrat: documentEmailTextTemplateSchema.extend({
    activitiesList: z.string().max(20_000).default(""),
    guideUrl: z.string().trim().max(2_000).default(""),
    destinationUrl: z.string().trim().max(2_000).default(""),
  }),
  facture: documentEmailTextTemplateSchema,
  bookingRequestApproved: documentEmailTextTemplateSchema.extend({
    smsBody: z.string().trim().min(1).max(1_000),
    activitiesList: z.string().max(20_000).default(""),
    guideUrl: z.string().trim().max(2_000).default(""),
    destinationUrl: z.string().trim().max(2_000).default(""),
  }),
});
const dailyReservationEmailSettingsSchema = z.object({
  enabled: z.boolean(),
  recipients: z
    .array(
      z.object({
        email: z.string().trim().email(),
        enabled: z.boolean().default(true),
        send_if_empty: z.boolean().default(false),
      }),
    )
    .default([]),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
});
const telegramNotificationSettingsSchema = z.object({
  enabled: z.boolean(),
  bot_token: z.string().trim().optional().default(""),
  chat_ids: z
    .array(z.string().trim().min(1))
    .default([]),
  recipient_user_ids: z.array(z.string().trim().min(1)).default([]),
  notify_gite_checked: z.boolean().optional(),
  gite_check_mentions: z.array(z.string().trim().regex(/^@?[a-zA-Z][a-zA-Z0-9_]{4,31}$/, "Pseudo Telegram invalide.")).optional(),
  notify_booking_request_created: z.boolean().optional(),
  notify_booking_request_approved: z.boolean().optional(),
  notify_contract_return_overdue: z.boolean().optional(),
  notify_invoice_payment_overdue: z.boolean().optional(),
  notify_cleaning_check_reminder: z.boolean().optional(),
});
const dailyReservationEmailRunSchema = z.object({
  force: z.boolean().optional().default(false),
});
const telegramNotificationTestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .optional()
    .default("Message de test Telegram depuis Contrats."),
});
const smartlifeAutomationRuleSchema = z.object({
  id: z.string().trim().min(1).optional(),
  enabled: z.boolean().optional().default(true),
  label: z.string().default(""),
  gite_ids: z.array(z.string().trim().min(1)).default([]),
  trigger: z
    .enum([
      "before-arrival",
      "after-arrival",
      "before-departure",
      "after-departure",
    ])
    .default("before-arrival"),
  offset_minutes: z.number().int().min(0).max(14 * 24 * 60).default(60),
  action: z
    .enum(["device-on", "device-off"])
    .optional()
    .default("device-on"),
  device_id: z.string().default(""),
  device_name: z.string().default(""),
  command_code: z.string().default(""),
  command_label: z
    .preprocess(emptyStringToNull, z.string().trim().nullable())
    .optional()
    .default(null),
  command_value: z.boolean().optional().default(true),
});
const smartlifeEnergyDeviceSchema = z.object({
  id: z.string().trim().min(1).optional(),
  enabled: z.boolean().optional().default(true),
  gite_id: z.string().trim().min(1),
  device_id: z.string().trim().min(1),
  device_name: z.string().default(""),
  role: z.enum(["primary", "informational"]).default("informational"),
});
const smartlifeAutomationSettingsSchema = z.object({
  enabled: z.boolean(),
  region: z.enum(["eu", "eu-west", "us", "us-e", "in", "cn"]).default("eu"),
  access_id: z.string().optional(),
  access_secret: z.string().optional(),
  rules: z.array(smartlifeAutomationRuleSchema).default([]),
  energy_devices: z.array(smartlifeEnergyDeviceSchema).default([]),
});
const smartlifeConnectionSettingsSchema = smartlifeAutomationSettingsSchema.pick({
  enabled: true,
  region: true,
  access_id: true,
  access_secret: true,
});
const smartlifeRulesSettingsSchema = z.object({
  rules: z.array(smartlifeAutomationRuleSchema).default([]),
});
const smartlifeMeterSettingsSchema = z.object({
  energy_devices: z.array(smartlifeEnergyDeviceSchema).default([]),
});
const smartlifeTestCommandSchema = z.object({
  device_id: z.string().trim().min(1),
  command_code: z.string().trim().min(1),
  command_value: z.boolean(),
});
const serverSecuritySettingsSchema = z.object({
  currentPassword: z.string().optional(),
  newPassword: z
    .string()
    .trim()
    .min(12, "Le nouveau mot de passe doit contenir au moins 12 caractères.")
    .optional(),
  sessionDurationHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 90),
});
const apiTokenSchema = z.object({
  name: z.string().trim().min(1).max(120),
  scopes: z.array(z.enum(API_TOKEN_SCOPES)).min(1),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

type SourceImportItem = z.infer<typeof sourceImportItemSchema>;
type SourceImportPayload = z.infer<typeof sourceImportSchema>;
type SourceImportUnknownExample = {
  source_id: string | null;
  type: string | null;
  url: string | null;
};
type SourceImportUnknownGite = {
  source_gite_id: string;
  count: number;
  sample_type: string | null;
  sample_url: string | null;
  sample_source_id: string | null;
  sample_gite_nom: string | null;
  sample_gite_prefixe: string | null;
  sample_types: string[];
  sample_hosts: string[];
  examples: SourceImportUnknownExample[];
  mapped_to: string | null;
};

const extractUrlHost = (url: string | null | undefined) => {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
};

const buildSourceColorSettingsResponse = async (palette = false) => {
  const [availableSources, colors, catalog] = await Promise.all([
    listDeclarationSources(),
    palette ? readSourceColorSettings().colors : readBookingSourceColors(),
    palette ? listBookingChannels() : null,
  ]);
  return {
    colors,
    ...(catalog ? { booking_channel_keys: catalog.channels.map(({ key }) => bookingChannelMatchKey(key)) } : {}),
    available_sources: [
      ...new Set([...availableSources, ...Object.keys(colors)]),
    ].sort((left, right) =>
      left.localeCompare(right, "fr", { sensitivity: "base" }),
    ),
  };
};

const buildSmsTextSettingsResponse = () => {
  const settings = readSmsTextSettings(buildDefaultSmsTextSettings());
  return {
    texts: settings.texts,
  };
};

const buildImportLogResponse = (limitRaw: unknown) => {
  const rawLimit =
    typeof limitRaw === "string"
      ? Number.parseInt(limitRaw, 10)
      : Number(limitRaw);
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, IMPORT_LOG_LIMIT)
      : 5;
  const entries = readTraceabilityLog();
  return {
    entries: entries.slice(0, limit),
    total: entries.length,
    limit,
  };
};

const requireCronTriggerToken = (
  req: any,
  res: any,
  next: (err?: unknown) => void,
) => {
  if (!getCronTriggerToken()) {
    return res.status(503).json({
      error: "CRON_TRIGGER_TOKEN ou INTEGRATION_API_TOKEN non configuré.",
    });
  }

  if (!hasValidCronTriggerToken(req)) {
    return res.status(401).json({ error: "Token cron invalide." });
  }

  return next();
};

const analyzeIcalSourcesImport = async (payload: SourceImportPayload) => {
  const gites = await prisma.gite.findMany({
    select: { id: true },
  });
  const localGiteIds = new Set(gites.map((gite) => gite.id));
  const mapping = payload.gite_mapping ?? {};

  const mapping_errors = Object.entries(mapping)
    .filter(([, targetGiteId]) => !localGiteIds.has(targetGiteId))
    .map(([sourceGiteId, targetGiteId]) => ({
      source_gite_id: sourceGiteId,
      mapped_to: targetGiteId,
      message: `Le gîte cible ${targetGiteId} est introuvable.`,
    }));

  const unknownBySourceId = new Map<
    string,
    {
      count: number;
      sample_type: string | null;
      sample_url: string | null;
      sample_source_id: string | null;
      sample_gite_nom: string | null;
      sample_gite_prefixe: string | null;
      sample_types: Set<string>;
      sample_hosts: Set<string>;
      examples: SourceImportUnknownExample[];
    }
  >();

  const rows = payload.sources.map((row) => {
    if (localGiteIds.has(row.gite_id)) {
      return {
        ...row,
        resolved_gite_id: row.gite_id,
      };
    }

    const previous = unknownBySourceId.get(row.gite_id) ?? {
      count: 0,
      sample_type: null,
      sample_url: null,
      sample_source_id: null,
      sample_gite_nom: null,
      sample_gite_prefixe: null,
      sample_types: new Set<string>(),
      sample_hosts: new Set<string>(),
      examples: [],
    };
    const normalizedType = row.type.trim();
    const host = extractUrlHost(row.url);
    if (normalizedType) previous.sample_types.add(normalizedType);
    if (host) previous.sample_hosts.add(host);
    if (
      previous.examples.length < 4 &&
      !previous.examples.some((example) => example.url === row.url)
    ) {
      previous.examples.push({
        source_id: row.id ?? null,
        type: row.type ?? null,
        url: row.url ?? null,
      });
    }

    unknownBySourceId.set(row.gite_id, {
      ...previous,
      count: previous.count + 1,
      sample_type: previous.sample_type ?? row.type ?? null,
      sample_url: previous.sample_url ?? row.url ?? null,
      sample_source_id: previous.sample_source_id ?? row.id ?? null,
      sample_gite_nom: previous.sample_gite_nom ?? row.gite_nom ?? null,
      sample_gite_prefixe:
        previous.sample_gite_prefixe ?? row.gite_prefixe ?? null,
    });

    const mapped = mapping[row.gite_id];
    return {
      ...row,
      resolved_gite_id: mapped && localGiteIds.has(mapped) ? mapped : null,
    };
  });

  const unknown_gites: SourceImportUnknownGite[] = [
    ...unknownBySourceId.entries(),
  ].map(([sourceGiteId, item]) => {
    const mapped = mapping[sourceGiteId];
    return {
      source_gite_id: sourceGiteId,
      count: item.count,
      sample_type: item.sample_type,
      sample_url: item.sample_url,
      sample_source_id: item.sample_source_id,
      sample_gite_nom: item.sample_gite_nom,
      sample_gite_prefixe: item.sample_gite_prefixe,
      sample_types: [...item.sample_types],
      sample_hosts: [...item.sample_hosts],
      examples: item.examples,
      mapped_to: mapped && localGiteIds.has(mapped) ? mapped : null,
    };
  });

  const unresolved_gites = unknown_gites.filter((item) => !item.mapped_to);
  const ready_count = rows.filter((row) =>
    Boolean(row.resolved_gite_id),
  ).length;

  return {
    rows,
    unknown_gites,
    unresolved_gites,
    unresolved_count: unresolved_gites.length,
    mapping_errors,
    total_count: payload.sources.length,
    ready_count,
    can_import: unresolved_gites.length === 0 && mapping_errors.length === 0,
  };
};

router.get("/security", async (req, res, next) => {
  try {
    const settings = await buildServerSecuritySettingsState(req);
    res.json(settings);
  } catch (error) {
    next(error);
  }
});

router.put("/security", async (req, res, next) => {
  try {
    const currentUser = await getAuthenticatedAppUser(req);
    if ((await isServerAuthRequired()) && !currentUser?.permissions.isOwner) {
      return res.status(403).json({
        error: "Le privilège propriétaire est requis pour modifier la sécurité.",
        code: "OWNER_REQUIRED",
      });
    }
    const payload = serverSecuritySettingsSchema.parse(req.body);
    const result = await updateServerSecuritySettings(
      payload,
      getServerAuthSessionIdFromRequest(req),
    );
    if (result.session) {
      setServerAuthCookie(req, res, result.session);
    }
    const passwordConfigured = true;
    res.json({
      settings: {
        enabled: passwordConfigured,
        passwordConfigured,
        sessionDurationHours: result.settings.sessionDurationHours,
        sessionExpiresAt: result.session?.expiresAt ?? null,
      },
      session: {
        required: passwordConfigured,
        authenticated: passwordConfigured ? Boolean(result.session) : true,
        passwordConfigured,
        sessionDurationHours: result.settings.sessionDurationHours,
        sessionExpiresAt: result.session?.expiresAt ?? null,
        user: await getAuthenticatedAppUser(req),
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get("/api-tokens", async (_req, res, next) => {
  try {
    res.json(await listApiTokens());
  } catch (error) {
    next(error);
  }
});

router.post("/api-tokens", async (req, res, next) => {
  try {
    const payload = apiTokenSchema.parse(req.body);
    const expiresAt = payload.expiresInDays ? new Date(Date.now() + payload.expiresInDays * 86_400_000) : null;
    res.status(201).json(await createApiToken({ name: payload.name, scopes: payload.scopes, expiresAt }));
  } catch (error) {
    next(error);
  }
});

router.delete("/api-tokens/:id", async (req, res, next) => {
  try {
    if (!(await revokeApiToken(req.params.id))) return res.status(404).json({ error: "Jeton introuvable ou déjà révoqué." });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.get("/ical-sources", async (_req, res, next) => {
  try {
    const sources = await listIcalSources(false);
    res.json(sources);
  } catch (error) {
    next(error);
  }
});

router.get("/ical-exports", async (_req, res, next) => {
  try {
    res.json(await listIcalExportFeeds());
  } catch (error) {
    next(error);
  }
});

router.get("/ical-operations", (_req, res, next) => {
  try {
    res.json(getOperationsCalendarSettings());
  } catch (error) {
    next(error);
  }
});

router.post("/ical-operations/reset-token", (_req, res, next) => {
  try {
    res.json(resetOperationsCalendarToken());
  } catch (error) {
    next(error);
  }
});

router.post("/ical-exports/:giteId/reset", async (req, res, next) => {
  try {
    const gite = await prisma.gite.findUnique({
      where: { id: req.params.giteId },
      select: {
        id: true,
        nom: true,
      },
    });
    if (!gite) {
      return res.status(404).json({ error: "Gîte introuvable." });
    }

    const from = getIcalExportWindowStart();
    const reservationRows = await prisma.reservation.findMany({
      where: {
        gite_id: gite.id,
        date_sortie: { gte: from },
      },
      select: {
        id: true,
        gite_id: true,
        origin_system: true,
        export_to_ical: true,
        commentaire: true,
        source_paiement: true,
        prix_total: true,
        prix_par_nuit: true,
      },
    });

    const exportableReservationIds = reservationRows
      .filter((reservation) => shouldExportReservationToIcal(reservation))
      .map((reservation) => reservation.id);

    let reset_count = 0;
    if (exportableReservationIds.length > 0) {
      const result = await prisma.reservation.updateMany({
        where: {
          id: { in: exportableReservationIds },
        },
        data: {
          export_to_ical: false,
        },
      });
      reset_count = result.count;
    }

    res.json({
      gite_id: gite.id,
      gite_nom: gite.nom,
      reset_count,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/ical-exports/:giteId/reset-token", async (req, res, next) => {
  try {
    const gite = await prisma.gite.update({
      where: { id: req.params.giteId },
      data: { ical_export_token: generateIcalExportToken() },
      select: {
        id: true,
        nom: true,
        prefixe_contrat: true,
        ordre: true,
        ical_export_token: true,
      },
    });

    res.json({
      id: gite.id,
      nom: gite.nom,
      prefixe_contrat: gite.prefixe_contrat,
      ordre: gite.ordre,
      ical_export_token: gite.ical_export_token,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/ical-sources", async (req, res, next) => {
  try {
    const payload = sourcePayloadSchema.parse(req.body);
    const gite = await prisma.gite.findUnique({
      where: { id: payload.gite_id },
      select: { id: true },
    });
    if (!gite) {
      return res.status(404).json({ error: "Gîte introuvable." });
    }

    const duplicate = await prisma.icalSource.findFirst({
      where: {
        gite_id: payload.gite_id,
        url: payload.url,
      },
      select: { id: true },
    });

    if (duplicate) {
      return res
        .status(409)
        .json({ error: "Cette URL iCal existe déjà pour ce gîte." });
    }

    const aggregate = await prisma.icalSource.aggregate({
      where: { gite_id: payload.gite_id },
      _max: { ordre: true },
    });

    const created = await prisma.icalSource.create({
      data: {
        ...payload,
        ordre: (aggregate._max.ordre ?? -1) + 1,
      },
      include: {
        gite: {
          select: {
            id: true,
            nom: true,
            prefixe_contrat: true,
            ordre: true,
          },
        },
      },
    });

    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
});

router.get("/ical-sources/export", async (_req, res, next) => {
  try {
    const sources = await listIcalSources(false);
    const exportRows = sources.map((source) => ({
      id: source.id,
      gite_id: source.gite_id,
      gite_nom: source.gite?.nom ?? null,
      gite_prefixe: source.gite?.prefixe_contrat ?? null,
      type: source.type,
      url: source.url,
      include_summary: source.include_summary,
      exclude_summary: source.exclude_summary,
      is_active: source.is_active,
      ordre: source.ordre,
    }));

    res.json({
      version: 1,
      exported_at: new Date().toISOString(),
      sources: exportRows,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/ical-sources/import", async (req, res, next) => {
  try {
    const payload = sourceImportSchema.parse(req.body);
    const analysis = await analyzeIcalSourcesImport(payload);
    if (analysis.mapping_errors.length > 0) {
      return res.status(400).json({
        error: "Le mapping des gîtes contient des cibles introuvables.",
        mapping_errors: analysis.mapping_errors,
      });
    }
    if (analysis.unresolved_count > 0) {
      return res.status(400).json({
        error:
          "Certains gîtes importés sont introuvables. Analysez et attribuez-les avant l'import.",
        unknown_gites: analysis.unknown_gites,
        unresolved_count: analysis.unresolved_count,
      });
    }
    const rows = analysis.rows.map((row) => ({
      ...row,
      gite_id: row.resolved_gite_id as string,
    }));

    const seenIds = new Set<string>();
    const seenKeys = new Set<string>();
    for (const row of rows) {
      if (row.id) {
        if (seenIds.has(row.id)) {
          return res.status(400).json({
            error: `Identifiant source dupliqué dans l'import: ${row.id}`,
          });
        }
        seenIds.add(row.id);
      }

      const key = `${row.gite_id}::${row.url}`;
      if (seenKeys.has(key)) {
        return res.status(400).json({
          error: `URL iCal dupliquée dans l'import pour le même gîte: ${row.url}`,
        });
      }
      seenKeys.add(key);
    }

    const giteIds = [...new Set(rows.map((row) => row.gite_id))];
    const existingGites = await prisma.gite.findMany({
      where: { id: { in: giteIds } },
      select: { id: true },
    });
    if (existingGites.length !== giteIds.length) {
      return res
        .status(400)
        .json({ error: "L'import contient un gîte introuvable." });
    }

    const existingSources = await prisma.icalSource.findMany({
      select: { id: true, gite_id: true, url: true, ordre: true },
    });
    const existingById = new Map(
      existingSources.map((source) => [source.id, source]),
    );
    const existingByKey = new Map(
      existingSources.map((source) => [
        `${source.gite_id}::${source.url}`,
        source,
      ]),
    );

    const nextOrderByGite = new Map<string, number>();
    for (const source of existingSources) {
      const current = nextOrderByGite.get(source.gite_id) ?? 0;
      if (source.ordre + 1 > current) {
        nextOrderByGite.set(source.gite_id, source.ordre + 1);
      }
    }

    let createdCount = 0;
    let updatedCount = 0;

    const normalizeSourceData = (row: SourceImportItem) => {
      const data = {
        gite_id: row.gite_id,
        type: row.type,
        url: row.url,
        include_summary: row.include_summary ?? null,
        exclude_summary: row.exclude_summary ?? null,
        is_active: row.is_active,
      };

      if (typeof row.ordre === "number") {
        return { ...data, ordre: row.ordre };
      }

      return data;
    };

    await prisma.$transaction(async (tx) => {
      for (const row of rows) {
        const key = `${row.gite_id}::${row.url}`;
        const existingByRowId = row.id
          ? (existingById.get(row.id) ?? null)
          : null;
        const existingByRowKey = existingByKey.get(key) ?? null;
        const target = existingByRowId ?? existingByRowKey;

        if (target) {
          await tx.icalSource.update({
            where: { id: target.id },
            data: normalizeSourceData(row),
          });

          updatedCount += 1;

          if (`${target.gite_id}::${target.url}` !== key) {
            existingByKey.delete(`${target.gite_id}::${target.url}`);
          }
          const updatedEntry = {
            id: target.id,
            gite_id: row.gite_id,
            url: row.url,
            ordre: typeof row.ordre === "number" ? row.ordre : target.ordre,
          };
          existingById.set(target.id, updatedEntry);
          existingByKey.set(key, updatedEntry);
          continue;
        }

        const nextOrder = nextOrderByGite.get(row.gite_id) ?? 0;
        const createData = {
          ...(row.id ? { id: row.id } : {}),
          ...normalizeSourceData(row),
          ordre: typeof row.ordre === "number" ? row.ordre : nextOrder,
        };

        const created = await tx.icalSource.create({
          data: createData,
          select: { id: true, gite_id: true, url: true, ordre: true },
        });

        createdCount += 1;
        nextOrderByGite.set(
          row.gite_id,
          Math.max(nextOrder + 1, created.ordre + 1),
        );
        existingById.set(created.id, created);
        existingByKey.set(`${created.gite_id}::${created.url}`, created);
      }
    });

    res.json({
      created_count: createdCount,
      updated_count: updatedCount,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/ical-sources/import/preview", async (req, res, next) => {
  try {
    const payload = sourceImportSchema.parse(req.body);
    const analysis = await analyzeIcalSourcesImport(payload);
    res.json({
      total_count: analysis.total_count,
      ready_count: analysis.ready_count,
      unresolved_count: analysis.unresolved_count,
      unknown_gites: analysis.unknown_gites,
      mapping_errors: analysis.mapping_errors,
      can_import: analysis.can_import,
    });
  } catch (error) {
    next(error);
  }
});

router.put("/ical-sources/:id", async (req, res, next) => {
  try {
    const payload = sourcePayloadSchema.parse(req.body);
    const existing = await prisma.icalSource.findUnique({
      where: { id: req.params.id },
      select: { id: true },
    });
    if (!existing) {
      return res.status(404).json({ error: "Source iCal introuvable." });
    }

    const gite = await prisma.gite.findUnique({
      where: { id: payload.gite_id },
      select: { id: true },
    });
    if (!gite) {
      return res.status(404).json({ error: "Gîte introuvable." });
    }

    const duplicate = await prisma.icalSource.findFirst({
      where: {
        id: { not: existing.id },
        gite_id: payload.gite_id,
        url: payload.url,
      },
      select: { id: true },
    });

    if (duplicate) {
      return res
        .status(409)
        .json({ error: "Cette URL iCal existe déjà pour ce gîte." });
    }

    const updated = await prisma.icalSource.update({
      where: { id: existing.id },
      data: payload,
      include: {
        gite: {
          select: {
            id: true,
            nom: true,
            prefixe_contrat: true,
            ordre: true,
          },
        },
      },
    });

    res.json(updated);
  } catch (error) {
    next(error);
  }
});

router.delete("/ical-sources/:id", async (req, res, next) => {
  try {
    const existing = await prisma.icalSource.findUnique({
      where: { id: req.params.id },
      select: { id: true },
    });
    if (!existing) {
      return res.status(404).json({ error: "Source iCal introuvable." });
    }

    await prisma.icalSource.delete({ where: { id: existing.id } });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.get("/ical/cron", (_req, res) => {
  res.json(getIcalCronState());
});

router.put("/ical/cron", async (req, res, next) => {
  try {
    const payload = cronConfigSchema.parse(req.body) as IcalCronConfig;
    const config = await updateIcalSyncCronConfig(payload);
    res.json({
      config,
      state: getIcalCronState(),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/ical/cron/config", (_req, res) => {
  res.json(getIcalSyncCronConfig());
});

router.get("/ical/cron/export", (_req, res) => {
  res.json({
    version: 1,
    exported_at: new Date().toISOString(),
    config: getIcalSyncCronConfig(),
  });
});

router.post("/ical/cron/import", async (req, res, next) => {
  try {
    const payload = cronImportSchema.parse(req.body);
    const patch = "config" in payload ? payload.config : payload;
    const config = await updateIcalSyncCronConfig(
      patch as Partial<IcalCronConfig>,
    );
    res.json({
      config,
      state: getIcalCronState(),
    });
  } catch (error) {
    next(error);
  }
});

router.post("/ical/preview", async (_req, res, next) => {
  try {
    const preview = await previewIcalReservations();
    res.json(preview);
  } catch (error) {
    next(error);
  }
});

router.post("/ical/sync", async (_req, res, next) => {
  try {
    const summary = await syncIcalReservations({ log_source: "ical-manual" });
    res.json(summary);
  } catch (error) {
    if (error instanceof IcalSyncAlreadyRunningError) {
      return res.status(409).json({ error: error.message, code: "ICAL_SYNC_RUNNING" });
    }
    next(error);
  }
});

router.post("/ical/auto-sync", async (_req, res, next) => {
  try {
    const result = await runAppLoadIcalSync();
    res.json(result);
  } catch (error) {
    next(error);
  }
});

const runIcalCronHttp = async (
  _req: any,
  res: any,
  next: (err?: unknown) => void,
) => {
  try {
    const outcome = await runScheduledIcalSync();
    res.json({
      ok: outcome.status === "success",
      status: outcome.status,
      state: getIcalCronState(),
      summary: outcome.result,
    });
  } catch (error) {
    next(error);
  }
};

router.get("/ical/cron/run", requireCronTriggerToken, runIcalCronHttp);
router.post("/ical/cron/run", requireCronTriggerToken, runIcalCronHttp);

const runDailyReservationEmailHttp = async (
  req: any,
  res: any,
  next: (err?: unknown) => void,
) => {
  try {
    const force =
      req.method === "GET"
        ? ["1", "true", "yes", "on"].includes(
            String(req.query.force ?? "").trim().toLowerCase(),
          )
        : dailyReservationEmailRunSchema.parse(req.body ?? {}).force;
    const summary = await runDailyReservationEmail({
      force,
      triggered_by: "http",
    });
    res.json({
      ok: summary.email_sent || summary.skipped_reason !== null,
      state: getDailyReservationEmailState(),
      summary,
    });
  } catch (error) {
    next(error);
  }
};

router.get(
  "/daily-reservation-email/run",
  requireCronTriggerToken,
  runDailyReservationEmailHttp,
);
router.post(
  "/daily-reservation-email/run",
  requireCronTriggerToken,
  runDailyReservationEmailHttp,
);

router.get("/import-log", (req, res) => {
  res.json(buildImportLogResponse(req.query.limit));
});

router.get("/import-log/pump/:sessionId/count", (req, res) => {
  const count = readPumpImportReservationCount(req.params.sessionId);
  if (count === undefined) return res.status(404).json({ error: "Actualisation Pump introuvable." });
  return res.json({ count });
});

router.get("/tourist-tax-collection", async (_req, res, next) => {
  try { res.json(await touristTaxCollectionResponse()); } catch (error) { next(error); }
});
router.get("/tourist-tax-collection/defaults", async (_req, res, next) => {
  try { res.json(await listBookingChannelDefaults()); } catch (error) { next(error); }
});
router.put("/tourist-tax-collection", async (req, res, next) => {
  try { res.json(await saveTouristTaxCollectionSettings(req.body)); } catch (error) { next(error); }
});
router.post("/tourist-tax-collection/preview", async (req, res, next) => {
  try { res.json(await previewTouristTaxReapply(req.body)); } catch (error) { next(error); }
});
router.post("/tourist-tax-collection/apply", async (req, res, next) => {
  try { const user = await getAuthenticatedAppUser(req); res.json(await applyTouristTaxReapply(req.body, user?.id)); } catch (error) { next(error); }
});

router.get("/reservation-payments", async (_req, res, next) => {
  try {
    res.json(await readReservationPaymentSettings());
  } catch (error) {
    next(error);
  }
});
router.put("/reservation-payments", async (req, res, next) => {
  try {
    res.json(await saveReservationPaymentSettings(req.body));
  } catch (error) {
    next(error);
  }
});
router.patch("/reservation-payments", async (req, res, next) => {
  try { res.json(await saveGeneralReservationPaymentSettings(req.body)); } catch (error) { next(error); }
});

const visibleBookingChannels = <T extends BookingChannelsResponse>(data: T, canViewAmounts: boolean | undefined): T =>
  canViewAmounts === false
    ? { ...data, channels: data.channels.map((channel) => ({ ...channel, payment: null })) }
    : data;

router.get("/booking-channels", async (_req, res, next) => {
  try {
    const data = await listBookingChannels();
    res.json(visibleBookingChannels(data, res.locals.authenticatedAppUser?.permissions.canViewAmounts));
  } catch (error) { next(error); }
});
router.post("/booking-channels", async (req, res, next) => {
  try {
    const { label } = bookingChannelCreateSchema.parse(req.body);
    const saved = await createBookingChannel(label);
    res.status(201).json(visibleBookingChannels(saved, res.locals.authenticatedAppUser?.permissions.canViewAmounts));
  } catch (error) { next(error); }
});
router.put("/booking-channels/:key", async (req, res, next) => {
  try {
    const payload = bookingChannelUpdateSchema.parse(req.body);
    const user = res.locals.authenticatedAppUser;
    if (payload.payment && user && !user.permissions.canViewAmounts) {
      return res.status(403).json({ error: "Le privilège d’accès aux montants est requis pour modifier les commissions." });
    }
    const saved = await updateBookingChannel(bookingSourceSchema.parse(req.params.key), payload);
    res.json(visibleBookingChannels(saved, user?.permissions.canViewAmounts));
  } catch (error) { next(error); }
});


router.get("/source-colors", async (req, res, next) => {
  try {
    const palette = req.query.scope === "palette";
    const user = res.locals.authenticatedAppUser;
    if (palette && user && !user.permissions.isOwner && !user.pageAccess.includes("settings")) {
      return res.status(403).json({ error: "Permission métier insuffisante." });
    }
    res.json(await buildSourceColorSettingsResponse(palette));
  } catch (error) {
    next(error);
  }
});

router.get("/sms-texts", (_req, res, next) => {
  try {
    res.json(buildSmsTextSettingsResponse());
  } catch (error) {
    next(error);
  }
});

router.get("/document-email-texts", (_req, res, next) => {
  try {
    res.json(buildDocumentEmailTextSettingsResponse());
  } catch (error) {
    next(error);
  }
});

router.get("/daily-reservation-email", (_req, res, next) => {
  try {
    res.json(getDailyReservationEmailState());
  } catch (error) {
    next(error);
  }
});

router.get("/telegram", (_req, res, next) => {
  try {
    res.json(buildTelegramNotificationState());
  } catch (error) {
    next(error);
  }
});

router.get("/message-channels", (_req, res, next) => {
  try {
    const telegramConfig = readTelegramNotificationConfig(
      buildDefaultTelegramNotificationConfig(),
    );
    res.json({
      channels: listMessageChannels().map((channel) => ({
        ...channel,
        ...getMessageChannelAvailability(
          channel.id,
          channel.id === "telegram" ? telegramConfig : undefined,
        ),
      })),
    });
  } catch (error) {
    next(error);
  }
});



router.put("/source-colors", async (req, res, next) => {
  try {
    const payload = sourceColorSettingsSchema.parse(req.body ?? {});
    const current = readSourceColorSettings();
    const merged = mergeSourceColorSettings(current, payload);
    writeSourceColorSettings(merged);
    res.json(await buildSourceColorSettingsResponse(req.query.scope === "palette"));
  } catch (error) {
    next(error);
  }
});

router.put("/sms-texts", (req, res, next) => {
  try {
    const payload = smsTextSettingsSchema.parse(req.body ?? {});
    const current = readSmsTextSettings(buildDefaultSmsTextSettings());
    const merged = mergeSmsTextSettings(current, {
      texts: payload.texts.map((item) => ({
        id: item.id ?? "",
        title: item.title,
        text: item.text,
      })),
    });
    writeSmsTextSettings(merged);
    res.json(buildSmsTextSettingsResponse());
  } catch (error) {
    next(error);
  }
});

router.put("/document-email-texts", async (req, res, next) => {
  try {
    const payload = documentEmailTextSettingsSchema.parse(req.body ?? {});
    const current = readDocumentEmailTemplateSettings();
    const merged = mergeDocumentEmailTemplateSettings(current, payload);
    writeDocumentEmailTemplateSettings(merged);
    await versionDocumentEmailTemplates(merged);
    res.json(buildDocumentEmailTextSettingsResponse(merged));
  } catch (error) {
    next(error);
  }
});

router.put("/daily-reservation-email", async (req, res, next) => {
  try {
    const payload = dailyReservationEmailSettingsSchema.parse(
      req.body ?? {},
    ) as DailyReservationEmailConfig;
    await updateDailyReservationEmailConfig(payload);
    res.json(getDailyReservationEmailState());
  } catch (error) {
    next(error);
  }
});

router.put("/telegram", async (req, res, next) => {
  try {
    const payload = telegramNotificationSettingsSchema.parse(
      req.body ?? {},
    ) as Partial<TelegramNotificationConfig>;
    const current = readTelegramNotificationConfig(
      buildDefaultTelegramNotificationConfig(),
    );
    const merged = mergeTelegramNotificationConfig(current, payload);
    if (merged.enabled !== current.enabled) await preserveOwnerNotificationRules(current);
    writeTelegramNotificationConfig(merged);
    res.json(buildTelegramNotificationState(merged));
  } catch (error) {
    next(error);
  }
});

router.post("/telegram/test", async (req, res, next) => {
  try {
    const payload = telegramNotificationTestSchema.parse(req.body ?? {});
    const telegramConfig = readTelegramNotificationConfig(
      buildDefaultTelegramNotificationConfig(),
    );
    const result = await sendMessage("telegram", {
      message: payload.message,
      recipients: await resolveTelegramNotificationRecipients(telegramConfig),
      options: telegramConfig,
    });
    res.json({ ok: result.skipped_reason === null, ...result });
  } catch (error) {
    next(error);
  }
});

router.get("/smartlife", (_req, res) => {
  res.json(getSmartlifeAutomationState());
});

router.put("/smartlife", async (req, res, next) => {
  try {
    const payload = smartlifeAutomationSettingsSchema.parse(
      req.body ?? {},
    ) as unknown as Partial<SmartlifeAutomationConfig>;
    await updateSmartlifeAutomationConfig(payload);
    res.json(getSmartlifeAutomationState());
  } catch (error) {
    next(error);
  }
});

router.put("/smartlife/connection", async (req, res, next) => {
  try {
    const payload = smartlifeConnectionSettingsSchema.parse(
      req.body ?? {},
    ) as unknown as Partial<SmartlifeAutomationConfig>;
    await updateSmartlifeAutomationConfig(payload);
    res.json(getSmartlifeAutomationState());
  } catch (error) {
    next(error);
  }
});

router.put("/smartlife/rules", async (req, res, next) => {
  try {
    const payload = smartlifeRulesSettingsSchema.parse(
      req.body ?? {},
    ) as unknown as Partial<SmartlifeAutomationConfig>;
    await updateSmartlifeAutomationConfig(payload);
    res.json(getSmartlifeAutomationState());
  } catch (error) {
    next(error);
  }
});

router.put("/smartlife/meters", async (req, res, next) => {
  try {
    const payload = smartlifeMeterSettingsSchema.parse(
      req.body ?? {},
    ) as unknown as Partial<SmartlifeAutomationConfig>;
    await updateSmartlifeAutomationConfig(payload);
    res.json(getSmartlifeAutomationState());
  } catch (error) {
    next(error);
  }
});

router.get("/smartlife/devices", async (_req, res, next) => {
  try {
    const devices = await listSmartlifeDevicesForSettings();
    res.json({ devices });
  } catch (error) {
    next(error);
  }
});

router.post("/smartlife/test-command", async (req, res, next) => {
  try {
    const payload = smartlifeTestCommandSchema.parse(req.body ?? {});
    await sendSmartlifeTestCommand(payload);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post("/smartlife/run-now", async (_req, res, next) => {
  try {
    const summary = await runSmartlifeAutomation({ triggered_by: "manual" });
    res.json({
      ok: true,
      state: getSmartlifeAutomationState(),
      summary,
    });
  } catch (error) {
    next(error);
  }
});

const runSmartlifeHttp = async (_req: any, res: any, next: (err?: unknown) => void) => {
  try {
    const summary = await runSmartlifeAutomation({ triggered_by: "http" });
    res.json({
      ok: true,
      state: getSmartlifeAutomationState(),
      summary,
    });
  } catch (error) {
    next(error);
  }
};

router.get("/smartlife/run", requireCronTriggerToken, runSmartlifeHttp);
router.post("/smartlife/run", requireCronTriggerToken, runSmartlifeHttp);

router.post("/daily-reservation-email/send", async (req, res, next) => {
  try {
    const payload = dailyReservationEmailRunSchema.parse(req.body ?? {});
    const summary = await runDailyReservationEmail({
      force: payload.force,
      triggered_by: "manual",
    });
    res.json({
      ok: summary.email_sent || summary.skipped_reason !== null,
      state: getDailyReservationEmailState(),
      summary,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/pump/cron", (_req, res) => {
  res.json(getPumpCronState());
});

router.get("/pump/config", (_req, res) => {
  res.json(getPumpAutomationConfig());
});

router.put("/pump/config", (req, res, next) => {
  try {
    const payload = pumpAutomationConfigSchema.parse(
      req.body,
    ) as PumpAutomationConfig;
    const config = updatePumpAutomationConfig(payload);
    res.json({
      config,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/pump/config/import", (req, res, next) => {
  try {
    const payload = pumpAutomationConfigImportSchema.parse(req.body);
    const config = importPumpAutomationConfig(payload.config);
    res.json({
      config,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/pump/config/test-connection", async (_req, res, next) => {
  try {
    const payload = partialInputSchema(pumpAutomationConfigSchema).parse(_req.body ?? {});
    const result = await testPumpAutomationConnection(payload);
    res.json({ success: true, result });
  } catch (error) {
    next(error);
  }
});

router.post("/pump/config/test-scroll-target", async (_req, res, next) => {
  try {
    const payload = partialInputSchema(pumpAutomationConfigSchema).parse(_req.body ?? {});
    const result = await testPumpAutomationScrollTarget(payload);
    res.json({ success: true, result });
  } catch (error) {
    next(error);
  }
});

router.post("/pump/session/import", (req, res, next) => {
  try {
    const payload = pumpStorageStateImportSchema.parse(req.body);
    const result = importPersistedPumpSession(payload.storageState, {
      filename: payload.filename,
    });
    void syncPumpHealthAlerts("pump-session-import").catch(() => undefined);
    res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/pump/session/export", (_req, res, next) => {
  try {
    const exported = exportPersistedPumpSession();
    res.json({
      success: true,
      ...exported,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/pump/session/capture/status", (_req, res) => {
  res.json(getPumpSessionCaptureStatus());
});

router.post("/pump/session/capture/start", (_req, res, next) => {
  try {
    res.json(startPumpSessionCapture());
  } catch (error) {
    next(error);
  }
});

router.post("/pump/session/capture/cancel", async (_req, res, next) => {
  try {
    res.json(await cancelPumpSessionCapture());
  } catch (error) {
    next(error);
  }
});

router.get("/pump/session/renewal/status", (_req, res) => {
  res.json(getPumpSessionRenewalStatus());
});

router.post("/pump/session/renewal/start", (_req, res, next) => {
  try {
    res.json(startPumpSessionRenewal());
  } catch (error) {
    next(error);
  }
});

router.post("/pump/session/renewal/submit-code", async (req, res, next) => {
  try {
    const payload = pumpSessionRenewalSubmitCodeSchema.parse(req.body ?? {});
    res.json(await submitPumpSessionRenewalSmsCode(payload.code));
  } catch (error) {
    next(error);
  }
});

router.post("/pump/session/renewal/cancel", async (_req, res, next) => {
  try {
    res.json(await cancelPumpSessionRenewal());
  } catch (error) {
    next(error);
  }
});

router.put("/pump/cron", async (req, res, next) => {
  try {
    const payload = pumpCronConfigSchema.parse(req.body) as PumpCronConfig;
    const config = await updatePumpCronConfig(payload);
    res.json({
      config,
      state: getPumpCronState(),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/pump/status", async (_req, res, next) => {
  try {
    const status = await getPumpRefreshStatus();
    res.json(status);
  } catch (error) {
    next(error);
  }
});

router.get("/pump/health", async (_req, res, next) => {
  try {
    const health = await getPumpConnectionHealth();
    res.json(health);
  } catch (error) {
    next(error);
  }
});

router.post("/pump/refresh", async (_req, res, next) => {
  try {
    const result = await triggerPumpRefresh();
    res.json(result);
  } catch (error) {
    next(error);
  }
});

const runPumpCronHttp = async (
  _req: any,
  res: any,
  next: (err?: unknown) => void,
) => {
  try {
    const outcome = await runPumpCronImport();
    const health = await getPumpConnectionHealth();
    res.json({
      ok: true,
      state: getPumpCronState(),
      health,
      summary: outcome,
    });
  } catch (error) {
    next(error);
  }
};

router.get("/pump/cron/run", requireCronTriggerToken, runPumpCronHttp);
router.post("/pump/cron/run", requireCronTriggerToken, runPumpCronHttp);

router.post("/pump/preview", async (_req, res, next) => {
  try {
    const latest = await getPumpLatestReservations();
    const preview = await buildReservationsPreview(
      latest.reservations.map(normalizePumpReservation),
    );
    res.json({
      ...preview,
      pump: {
        session_id: latest.sessionId,
        status: latest.status,
        updated_at: latest.updatedAt ?? null,
        reservation_count: latest.reservationCount,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.post("/pump/import", async (req, res, next) => {
  try {
    const payload = z
      .object({
        selected_ids: z.array(z.string().trim().min(1)).optional(),
      })
      .parse(req.body);

    const latest = await getPumpLatestReservations();
    const preview = await buildReservationsPreview(
      latest.reservations.map(normalizePumpReservation),
    );
    const response = await importPreviewReservations(
      preview,
      payload.selected_ids,
      "pump",
    );
    res.json({
      ...response,
      pump: {
        session_id: latest.sessionId,
        status: latest.status,
        updated_at: latest.updatedAt ?? null,
        reservation_count: latest.reservationCount,
      },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
